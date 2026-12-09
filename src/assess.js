// Reads each answer that names the brand and records (a) how the brand is
// portrayed and (b) every factual claim made about it, checked against the
// brand's verified-facts sheet. This is the one scoring step that uses AI,
// so it costs a little per answer and is previewed like a run.
import Anthropic from "@anthropic-ai/sdk";
import { query, one } from "./db.js";

export const scoringModel = () => process.env.SCORING_MODEL || "claude-opus-5-5";
const RATES = { inputPerMTok: 4, outputPerMTok: 20 }; // claude-opus-5-5
export const EST_PER_ANSWER = 0.03;

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["sentiment", "sentiment_reason", "claims"],
  properties: {
    sentiment: { type: "string", enum: ["positive", "neutral", "negative"] },
    sentiment_reason: { type: "string" },
    claims: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["claim", "verdict", "fact"],
        properties: {
          claim: { type: "string" },
          verdict: { type: "string", enum: ["supported", "contradicted", "unverified"] },
          fact: { type: ["string", "null"] },
        },
      },
    },
  },
};

function instructions(brand, facts) {
  const sheet = facts.length
    ? facts.map((f, i) => `F${i + 1}. ${f}`).join("\n")
    : "(The verified-facts sheet is empty. Every claim is therefore unverified.)";
  return `You are auditing an AI assistant's answer for what it says about one company: ${brand}.

Verified facts about ${brand}, confirmed by the company:
${sheet}

Read the answer below and report:

1. sentiment: how ${brand} is portrayed to a buyer reading this answer. "positive" if it is recommended or described favourably, "negative" if the answer warns against it or describes it unfavourably, "neutral" if it is only listed or described without judgement. Give a one-sentence reason.

2. claims: each distinct factual statement the answer makes about ${brand} itself (locations, capabilities, products, numbers, history, ownership, certifications, terms). One short sentence per claim, in plain words. Skip statements about other companies and general industry facts. For each claim give a verdict using only the verified facts above:
   - "supported": a verified fact confirms it. Put that fact's label (for example "F2") in "fact".
   - "contradicted": a verified fact conflicts with it. Put that fact's label in "fact".
   - "unverified": the verified facts do not settle it. Set "fact" to null.
   Do not use your own knowledge of the company to decide a verdict.`;
}

export async function pending({ brandId, selfId, runId, redo }) {
  return query(
    `SELECT a.id, a.text, a.engine, a.run_id FROM answers a
     JOIN runs r ON r.id = a.run_id JOIN reports rp ON rp.id = r.report_id
     JOIN answer_mentions m ON m.answer_id = a.id AND m.entity_id = $2
     WHERE rp.brand_id = $1 AND a.status = 'ok' ${runId ? "AND a.run_id = $3" : ""}
       ${redo ? "" : "AND NOT EXISTS (SELECT 1 FROM answer_assessments x WHERE x.answer_id = a.id)"}
     ORDER BY a.id`,
    runId ? [brandId, selfId, runId] : [brandId, selfId],
  );
}

export async function assess({ brand, answers, onProgress }) {
  const client = new Anthropic();
  const facts = brand.profile?.facts ?? [];
  const system = instructions(brand.name, facts);
  let cost = 0;
  let failed = 0;
  for (const a of answers) {
    try {
      const res = await client.messages.create({
        model: scoringModel(),
        max_tokens: 16000,
        thinking: { type: "adaptive" },
        output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
        system,
        messages: [{ role: "user", content: `<answer>\n${a.text}\n</answer>` }],
      });
      if (res.stop_reason === "refusal") throw new Error("scoring model declined this answer");
      const text = res.content.filter((b) => b.type === "text").map((b) => b.text).join("");
      const out = JSON.parse(text);
      const usd = (res.usage.input_tokens / 1e6) * RATES.inputPerMTok + (res.usage.output_tokens / 1e6) * RATES.outputPerMTok;
      cost += usd;
      await query(`DELETE FROM answer_assessments WHERE answer_id = $1`, [a.id]);
      await query(
        `INSERT INTO answer_assessments (answer_id, sentiment, sentiment_reason, claims, facts_count, model, cost_usd)
         VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7)`,
        [a.id, out.sentiment, out.sentiment_reason, JSON.stringify(out.claims), facts.length, res.model, usd],
      );
      onProgress?.({ ok: true, answer: a, out });
    } catch (err) {
      failed++;
      onProgress?.({ ok: false, answer: a, error: err });
    }
  }
  return { done: answers.length - failed, failed, cost };
}

// Everything the Accuracy view needs for one run.
export async function loadAssessments(runId) {
  const rows = await query(
    `SELECT x.answer_id, x.sentiment, x.sentiment_reason, x.claims, x.facts_count, a.engine, p.text AS prompt
     FROM answer_assessments x JOIN answers a ON a.id = x.answer_id JOIN prompts p ON p.id = a.prompt_id
     WHERE a.run_id = $1 ORDER BY a.engine, a.id`,
    [runId],
  );
  const awaiting = await one(
    `SELECT count(*)::int AS n FROM answers a
     JOIN answer_mentions m ON m.answer_id = a.id JOIN entities e ON e.id = m.entity_id AND e.is_self
     WHERE a.run_id = $1 AND a.status = 'ok'
       AND NOT EXISTS (SELECT 1 FROM answer_assessments x WHERE x.answer_id = a.id)`,
    [runId],
  );
  return { rows, awaiting: awaiting.n };
}
