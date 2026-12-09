// Perplexity through its Agent API (Sonar chat completions ended Sept 2026).
// Written from the docs (Dec 2026); not yet exercised against the live API.
export const id = "perplexity";
export const label = "Perplexity";
export const envKey = "PERPLEXITY_API_KEY";
export const model = () => process.env.PERPLEXITY_MODEL || "perplexity/sonar";

let queue = Promise.resolve();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function send(prompt) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch("https://api.perplexity.ai/v1/agent", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.PERPLEXITY_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: model(), effort: "fast", input: prompt, tools: [{ type: "web_search" }] }),
    });
    const body = await res.json().catch(() => null);
    if (res.status === 429 && attempt < 5) {
      const after = Number(res.headers.get("retry-after"));
      await wait(after > 0 ? Math.min(after, 90) * 1000 : 15000 * (attempt + 1));
      continue;
    }
    await wait(1500);
    return { res, body };
  }
}

export async function ask(prompt) {
  // New accounts have a low requests-per-minute limit, so calls go one at a
  // time, spaced out, and a rate-limit reply is retried after a wait.
  const { res, body } = await (queue = queue.catch(() => {}).then(() => send(prompt)));
  if (!res.ok) throw new Error(`Perplexity ${res.status}: ${JSON.stringify(body)?.slice(0, 500)}`);

  const out = {
    model: body.model ?? model(),
    text: "",
    sources: [],
    inputTokens: body.usage?.input_tokens ?? 0,
    outputTokens: body.usage?.output_tokens ?? 0,
    searches: body.usage?.tool_calls_details?.search_web?.invocation ?? 0,
    costUsd: body.usage?.cost?.total_cost ?? undefined,
    raw: [body],
    stopReason: body.status,
  };
  const results = [];
  for (const item of body.output ?? []) {
    if (item.type === "message") {
      for (const part of item.content ?? []) if (part.type === "output_text") out.text += part.text ?? "";
    } else if (item.type === "search_results") {
      results.push(...(item.results ?? []));
    }
  }
  // Inline [n] markers in the answer refer to a result's id.
  const marked = new Set([...out.text.matchAll(/\[(\d+)\]/g)].map((m) => m[1]));
  for (const r of results) {
    if (r.url) out.sources.push({ url: r.url, title: r.title ?? null, cited: marked.has(String(r.id)) });
  }
  return out;
}
