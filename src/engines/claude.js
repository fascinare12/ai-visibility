import Anthropic from "@anthropic-ai/sdk";

export const id = "claude";
export const label = "Claude";
export const envKey = "ANTHROPIC_API_KEY";
export const model = () => process.env.CLAUDE_MODEL || "claude-opus-5-5";

let client;

// No system prompt and no fallback model: the audit records what this model
// says to a plain question. A refusal is stored as a refusal.
export async function ask(prompt, { country }) {
  client ??= new Anthropic();
  const messages = [{ role: "user", content: prompt }];
  const out = { text: "", sources: [], inputTokens: 0, outputTokens: 0, searches: 0, raw: [] };

  for (let turn = 0; turn < 6; turn++) {
    const stream = client.messages.stream({
      model: model(),
      max_tokens: 16000,
      thinking: { type: "adaptive" },
      output_config: { effort: "medium" },
      tools: [
        {
          type: "web_search_20260318",
          name: "web_search",
          max_uses: 5,
          ...(country ? { user_location: { type: "approximate", country } } : {}),
        },
      ],
      messages,
    });
    const msg = await stream.finalMessage();
    out.model = msg.model;
    out.raw.push(msg);
    out.inputTokens += msg.usage?.input_tokens ?? 0;
    out.outputTokens += msg.usage?.output_tokens ?? 0;
    out.searches += msg.usage?.server_tool_use?.web_search_requests ?? 0;

    for (const block of msg.content) {
      if (block.type === "text") {
        out.text += block.text;
        for (const c of block.citations ?? []) {
          if (c.url) out.sources.push({ url: c.url, title: c.title ?? null, cited: true });
        }
      } else if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
        for (const r of block.content) {
          if (r.url) out.sources.push({ url: r.url, title: r.title ?? null, cited: false });
        }
      }
    }

    if (msg.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: msg.content });
      continue;
    }
    out.stopReason = msg.stop_reason;
    break;
  }
  return out;
}
