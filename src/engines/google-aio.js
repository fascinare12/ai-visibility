// Google AI Overviews, read through SerpApi (Google has no API for them).
// Many searches show no AI Overview; that is recorded as "no answer", which is
// itself a finding. Written from the docs (Dec 2026); not yet run live.
export const id = "google-aio";
export const label = "Google AIO";
export const envKey = "SERPAPI_API_KEY";
export const model = () => "google-ai-overview";

async function serp(params) {
  const url = new URL("https://serpapi.com/search");
  for (const [k, v] of Object.entries({ ...params, api_key: process.env.SERPAPI_API_KEY })) url.searchParams.set(k, v);
  const res = await fetch(url);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`SerpApi ${res.status}: ${body?.error ?? "request failed"}`);
  return body;
}

function flatten(blocks, lines = []) {
  for (const b of blocks ?? []) {
    if (b.title) lines.push(b.title);
    if (b.snippet) lines.push(b.snippet);
    if (b.list) flatten(b.list, lines);
    if (b.text_blocks) flatten(b.text_blocks, lines);
  }
  return lines;
}

export async function ask(prompt, { country, language }) {
  const first = await serp({ engine: "google", q: prompt, gl: (country ?? "US").toLowerCase(), hl: language ?? "en" });
  let overview = first.ai_overview;
  let searches = 1;
  const raw = [{ ai_overview: overview ?? null, search_metadata: first.search_metadata }];

  // Sometimes Google needs a second request; the token expires within a minute.
  if (overview?.page_token && !overview.text_blocks) {
    const second = await serp({ engine: "google_ai_overview", page_token: overview.page_token });
    overview = second.ai_overview;
    searches = 2;
    raw.push({ ai_overview: overview ?? null, search_metadata: second.search_metadata });
  }

  const text = flatten(overview?.text_blocks).join("\n");
  if (!text) return { model: model(), text: "", sources: [], searches, raw, noAnswer: true };
  return {
    model: model(),
    text,
    sources: (overview.references ?? []).filter((r) => r.link).map((r) => ({ url: r.link, title: r.title ?? null, cited: true })),
    searches,
    raw,
    stopReason: "ok",
  };
}
