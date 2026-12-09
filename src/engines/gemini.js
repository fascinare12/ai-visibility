// Gemini with Google Search grounding, through the Interactions API.
// Written from the docs (Dec 2026); not yet exercised against the live API.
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

  // Usage field names are not documented on the grounding page; read the likely ones.
  const u = res.usage ?? {};
  out.inputTokens = u.total_input_tokens ?? u.input_tokens ?? 0;
  out.outputTokens = u.total_output_tokens ?? u.output_tokens ?? 0;
  return out;
}
