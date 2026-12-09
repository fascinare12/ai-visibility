import OpenAI from "openai";

export const id = "chatgpt";
export const label = "ChatGPT";
export const envKey = "OPENAI_API_KEY";
export const model = () => process.env.OPENAI_MODEL || "gpt-6.2-astra";

let client;

export async function ask(prompt, { country }) {
  client ??= new OpenAI();
  const res = await client.responses.create({
    model: model(),
    tools: [
      {
        type: "web_search",
        ...(country ? { user_location: { type: "approximate", country } } : {}),
      },
    ],
    include: ["web_search_call.action.sources"],
    input: prompt,
  });

  const out = {
    model: res.model,
    text: "",
    sources: [],
    inputTokens: res.usage?.input_tokens ?? 0,
    outputTokens: res.usage?.output_tokens ?? 0,
    searches: 0,
    raw: [res],
    stopReason: res.status,
  };

  for (const item of res.output ?? []) {
    if (item.type === "web_search_call") {
      out.searches += 1;
      for (const s of item.action?.sources ?? []) {
        if (s.url) out.sources.push({ url: s.url, title: s.title ?? null, cited: false });
      }
    } else if (item.type === "message") {
      for (const part of item.content ?? []) {
        if (part.type !== "output_text") continue;
        out.text += part.text;
        for (const a of part.annotations ?? []) {
          if (a.type === "url_citation" && a.url) {
            out.sources.push({ url: a.url, title: a.title ?? null, cited: true });
          }
        }
      }
    }
  }
  return out;
}
