import { query, one } from "./db.js";
import { ownsDomain } from "./analyze.js";

const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : "n/a");

// Summary of one run, optionally limited to one engine. Rates are over
// answers that completed; errored and refused answers are counted separately.
export async function summarize({ runId, entities, engine }) {
  const run = await one(`SELECT * FROM runs WHERE id = $1`, [runId]);
  if (!run) throw new Error(`No run ${runId}`);
  const where = engine ? `AND a.engine = $2` : ``;
  const args = engine ? [runId, engine] : [runId];

  const answers = await query(
    `SELECT a.id, a.engine, a.model, a.status, a.cost_usd, p.kind, t.name AS topic
     FROM answers a JOIN prompts p ON p.id = a.prompt_id JOIN topics t ON t.id = p.topic_id
     WHERE a.run_id = $1 ${where}`,
    args,
  );
  const ok = answers.filter((a) => a.status === "ok");
  const okIds = new Set(ok.map((a) => a.id));
  const mentions = (await query(
    `SELECT m.answer_id, m.entity_id FROM answer_mentions m JOIN answers a ON a.id = m.answer_id WHERE a.run_id = $1 ${where}`,
    args,
  )).filter((m) => okIds.has(m.answer_id));
  const sources = (await query(
    `SELECT s.answer_id, s.domain, s.cited FROM answer_sources s JOIN answers a ON a.id = s.answer_id WHERE a.run_id = $1 ${where}`,
    args,
  )).filter((s) => okIds.has(s.answer_id));

  const self = entities.find((e) => e.is_self);
  const kindOf = new Map(ok.map((a) => [a.id, a.kind]));
  const topicOf = new Map(ok.map((a) => [a.id, a.topic]));

  const ranking = entities.map((e) => {
    const mentioned = new Set(mentions.filter((m) => m.entity_id === e.id).map((m) => m.answer_id));
    const owned = sources.filter((s) => ownsDomain(e, s.domain));
    return {
      name: e.name,
      isSelf: e.is_self,
      hasDomain: (e.domains ?? []).length > 0,
      mentioned: mentioned.size,
      mentionedNeutral: [...mentioned].filter((id) => kindOf.get(id) === "neutral").length,
      cited: new Set(owned.filter((s) => s.cited).map((s) => s.answer_id)).size,
      considered: new Set(owned.map((s) => s.answer_id)).size,
    };
  });
  ranking.sort((a, b) => b.mentioned - a.mentioned || b.cited - a.cited || a.name.localeCompare(b.name));

  const selfRow = ranking.find((r) => r.isSelf);
  const neutral = ok.filter((a) => a.kind === "neutral").length;
  const branded = ok.filter((a) => a.kind === "branded").length;
  const selfMentioned = new Set(mentions.filter((m) => m.entity_id === self.id).map((m) => m.answer_id));

  const topics = [...new Set(ok.map((a) => a.topic))].map((name) => {
    const ids = ok.filter((a) => a.topic === name).map((a) => a.id);
    return { name, answers: ids.length, mentioned: ids.filter((id) => selfMentioned.has(id)).length };
  });

  const domains = new Map();
  for (const s of sources) {
    const d = domains.get(s.domain) ?? { domain: s.domain, considered: new Set(), cited: new Set() };
    d.considered.add(s.answer_id);
    if (s.cited) d.cited.add(s.answer_id);
    domains.set(s.domain, d);
  }
  const topDomains = [...domains.values()]
    .map((d) => ({ domain: d.domain, considered: d.considered.size, cited: d.cited.size }))
    .sort((a, b) => b.cited - a.cited || b.considered - a.considered)
    .slice(0, 15);

  return {
    run,
    engine: engine ?? "all engines",
    models: [...new Set(answers.map((a) => a.model).filter(Boolean))],
    counts: {
      answers: answers.length,
      ok: ok.length,
      errors: answers.filter((a) => a.status === "error").length,
      refused: answers.filter((a) => a.status === "refused").length,
      neutral,
      branded,
    },
    cost: answers.reduce((s, a) => s + Number(a.cost_usd ?? 0), 0),
    self: {
      name: self.name,
      rank: ranking.indexOf(selfRow) + 1,
      of: ranking.length,
      mentioned: selfRow.mentioned,
      mentionedNeutral: selfRow.mentionedNeutral,
      mentionedBranded: selfRow.mentioned - selfRow.mentionedNeutral,
      cited: selfRow.cited,
      considered: selfRow.considered,
    },
    ranking,
    topics,
    topDomains,
    sourcesTotal: sources.length,
    topicOf,
  };
}

export function format(s) {
  const c = s.counts;
  const L = [];
  L.push(`\n=== Run ${s.run.id} · ${s.run.size} · ${s.engine} ===`);
  L.push(`Models: ${s.models.join(", ") || "n/a"}   Actual cost: $${s.cost.toFixed(2)}`);
  L.push(`Answers: ${c.ok} completed of ${c.answers} (${c.errors} errors, ${c.refused} refused) · ${c.neutral} neutral, ${c.branded} branded`);
  L.push(``);
  L.push(`${s.self.name}`);
  L.push(`  Mentioned, all prompts:      ${s.self.mentioned}/${c.ok} (${pct(s.self.mentioned, c.ok)})`);
  L.push(`  Mentioned, neutral prompts:  ${s.self.mentionedNeutral}/${c.neutral} (${pct(s.self.mentionedNeutral, c.neutral)})   <- discovery`);
  L.push(`  Mentioned, branded prompts:  ${s.self.mentionedBranded}/${c.branded} (${pct(s.self.mentionedBranded, c.branded)})   <- recognition`);
  L.push(`  Cited as a source:           ${s.self.cited}/${c.ok} (${pct(s.self.cited, c.ok)})`);
  L.push(`  Read but not cited:          ${s.self.considered - s.self.cited}`);
  L.push(`  Rank by mentions:            ${s.self.rank} of ${s.self.of}`);
  L.push(``);
  L.push(`Rank  Mentioned  Cited  Read   Brand`);
  s.ranking.forEach((r, i) => {
    const cited = r.hasDomain ? String(r.cited) : "-";
    const read = r.hasDomain ? String(r.considered) : "-";
    L.push(`${String(i + 1).padStart(4)}  ${String(r.mentioned).padStart(9)}  ${cited.padStart(5)}  ${read.padStart(4)}   ${r.name}${r.isSelf ? "  <-" : ""}`);
  });
  if (s.ranking.some((r) => !r.hasDomain)) L.push(`  ("-" = no website on file for that brand, so its citations cannot be counted yet)`);
  L.push(``);
  L.push(`By topic (answers mentioning ${s.self.name})`);
  for (const t of s.topics) L.push(`  ${String(t.mentioned).padStart(2)}/${String(t.answers).padEnd(3)} ${t.name}`);
  L.push(``);
  L.push(`Top source domains (${s.sourcesTotal} sources in total)`);
  L.push(`  Cited  Read   Domain`);
  for (const d of s.topDomains) L.push(`  ${String(d.cited).padStart(5)}  ${String(d.considered).padStart(4)}   ${d.domain}`);
  return L.join("\n");
}
