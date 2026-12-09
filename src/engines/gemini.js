// Gemini with Google Search grounding, through the Interactions API.
// Checked live with one prompt on 2026-12-09.
import { GoogleGenAI } from "@google/genai";

export const id = "gemini";
export const label = "Gemini";
export const envKey = "GEMINI_API_KEY";
export const model = () => process.env.GEMINI_MODEL || "gemini-4-hydrogen";

let client;

export async function ask(prompt) {
  client ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  const res = await client.interactions.create({
    model: model(),
    input: prompt,
    tools: [{ type: "google_search" }],
  });

  const out = { model: res.model ?? model(), text: "", sources: [], searches: 0, raw: [res], stopReason: res.status };
  for (const step of res.steps ?? []) {
    if (step.type === "google_search_call") {
      out.searches += (step.arguments?.queries ?? []).length || 1;
    } else if (step.type === "model_output") {
      for (const block of step.content ?? []) {
        if (block.type !== "text") continue;
        out.text += block.text ?? "";
        for (const a of block.annotations ?? []) {
          if (a.type === "url_citation" && a.url) out.sources.push({ url: a.url, title: a.title ?? null, cited: true });
        }
      }
    }
  }
  if (!out.text && res.output_text) out.text = res.output_text;
  out.sources = await resolveSources(out.sources);

  // Usage field names are not documented on the grounding page; read the likely ones.
  const u = res.usage ?? {};
  out.inputTokens = u.total_input_tokens ?? u.input_tokens ?? 0;
  out.outputTokens = u.total_output_tokens ?? u.output_tokens ?? 0;
  return out;
}

// Gemini returns its sources as Google redirect links. Follow each one a single
// hop to get the real page; if that fails, fall back to the title, which
// Gemini normally sets to the site's domain.
const REDIRECT_HOST = "vertexaisearch.cloud.google.com";
const looksLikeDomain = (t) => /^[a-z0-9-]+([.][a-z0-9-]+)+$/i.test((t ?? "").trim());

async function resolveOne(url) {
  try {
    const res = await fetch(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(8000) });
    const loc = res.headers.get("location");
    return loc && /^https?:/i.test(loc) ? loc : null;
  } catch {
    return null;
  }
}

async function resolveSources(sources) {
  const isRedirect = (u) => { try { return new URL(u).hostname === REDIRECT_HOST; } catch { return false; } };
  const unique = [...new Set(sources.filter((s) => isRedirect(s.url)).map((s) => s.url))];
  const resolved = new Map();
  for (let i = 0; i < unique.length; i += 8) {
    const batch = unique.slice(i, i + 8);
    const got = await Promise.all(batch.map(resolveOne));
    batch.forEach((u, j) => resolved.set(u, got[j]));
  }
  return sources.map((s) => {
    if (!isRedirect(s.url)) return s;
    const real = resolved.get(s.url);
    if (real) return { ...s, url: real };
    if (looksLikeDomain(s.title)) return { ...s, url: `https://${s.title.trim()}/` };
    return s;
  });
}
