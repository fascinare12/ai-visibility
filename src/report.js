import { query, one } from "./db.js";
import { ownsDomain } from "./analyze.js";

const pct = (n, d) => (d ? `${Math.round((100 * n) / d)}%` : "n/a");

// Summary of one run, optionally limited to one engine. Rates are over
// answers that completed; errored and refused answers are counted separately.
export async function summarize({ runId, entities, engine, tierMax }) {
  const run = await one(`SELECT * FROM runs WHERE id = $1`, [runId]);
  if (!run) throw new Error(`No run ${runId}`);
  const where = engine ? `AND a.engine = $2` : ``;
  const args = engine ? [runId, engine] : [runId];

  const answers = (await query(
    `SELECT a.id, a.engine, a.model, a.status, a.cost_usd, p.kind, p.tier, t.name AS topic
     FROM answers a JOIN prompts p ON p.id = a.prompt_id JOIN topics t ON t.id = p.topic_id
     WHERE a.run_id = $1 ${where}`,
    args,
  )).filter((a) => !tierMax || a.tier <= tierMax);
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
      noAnswer: answers.filter((a) => a.status === "no_answer").length,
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
  L.push(`Answers: ${c.ok} completed of ${c.answers} (${c.errors} errors, ${c.refused} refused, ${c.noAnswer} with no AI answer shown) · ${c.neutral} neutral, ${c.branded} branded`);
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

// Side-by-side figures per engine, plus flags where engines tell different
// stories. A blended number can hide an engine that never surfaces the brand.
export const DISAGREE = { ratePoints: 25, rankPlaces: 3, minAnswers: 5 };

export async function compareEngines({ runId, entities }) {
  const run = await one(`SELECT engines FROM runs WHERE id = $1`, [runId]);
  if (!run) throw new Error(`No run ${runId}`);
  const rows = [];
  for (const engine of run.engines) {
    const s = await summarize({ runId, entities, engine });
    const c = s.counts;
    rows.push({
      engine,
      models: s.models,
      answers: c.ok,
      noAnswer: c.noAnswer,
      errors: c.errors,
      neutral: c.neutral,
      discovery: c.neutral ? s.self.mentionedNeutral / c.neutral : null,
      discoveryN: s.self.mentionedNeutral,
      recognition: c.branded ? s.self.mentionedBranded / c.branded : null,
      cited: c.ok ? s.self.cited / c.ok : null,
      citedN: s.self.cited,
      read: s.self.considered,
      rank: c.ok ? s.self.rank : null,
      of: s.self.of,
      leader: s.ranking.find((r) => !r.isSelf && r.mentioned > 0)?.name ?? null,
      cost: s.cost,
      topics: s.topics,
      summary: s,
    });
  }

  const usable = rows.filter((r) => r.neutral >= DISAGREE.minAnswers);
  const flags = [];
  const spread = (key, label, fmt) => {
    const vals = usable.filter((r) => r[key] != null);
    if (vals.length < 2) return;
    const hi = vals.reduce((a, b) => (b[key] > a[key] ? b : a));
    const lo = vals.reduce((a, b) => (b[key] < a[key] ? b : a));
    if ((hi[key] - lo[key]) * 100 >= DISAGREE.ratePoints) {
      flags.push({ metric: label, high: hi.engine, low: lo.engine, text: `${label}: ${hi.engine} ${fmt(hi)} vs ${lo.engine} ${fmt(lo)}` });
    }
  };
  spread("discovery", "Discovery", (r) => `${Math.round(r.discovery * 100)}% (${r.discoveryN}/${r.neutral})`);
  spread("cited", "Cited as a source", (r) => `${Math.round(r.cited * 100)}% (${r.citedN}/${r.answers})`);
  const ranked = usable.filter((r) => r.rank != null);
  if (ranked.length >= 2) {
    const best = ranked.reduce((a, b) => (b.rank < a.rank ? b : a));
    const worst = ranked.reduce((a, b) => (b.rank > a.rank ? b : a));
    if (worst.rank - best.rank >= DISAGREE.rankPlaces) {
      flags.push({ metric: "Rank", high: best.engine, low: worst.engine, text: `Rank by mentions: ${best.engine} #${best.rank} vs ${worst.engine} #${worst.rank}` });
    }
  }
  return { rows, flags };
}

export function formatComparison({ rows, flags }) {
  const p = (v) => (v == null ? "n/a" : `${Math.round(v * 100)}%`);
  const L = [`\nBy engine`, `  Engine      Answers  Discovery  Recognition  Cited  Rank  Most-mentioned competitor`];
  for (const r of rows) {
    L.push(`  ${r.engine.padEnd(11)} ${String(r.answers).padStart(7)}  ${p(r.discovery).padStart(9)}  ${p(r.recognition).padStart(11)}  ${p(r.cited).padStart(5)}  ${String(r.rank ?? "-").padStart(4)}  ${r.leader ?? "-"}`);
  }
  if (flags.length) {
    L.push(``, `  ENGINES DISAGREE — read each engine separately, not the blended figure:`);
    for (const f of flags) L.push(`   • ${f.text}`);
  }
  return L.join("\n");
}

// One row per run and engine, scored on the pulse panel only (tier 1), so a
// pulse run and a full run of the same report are directly comparable.
export async function trends({ reportId, entities }) {
  const runs = await query(`SELECT id, size, engines, repeats, note, started_at FROM runs WHERE report_id = $1 ORDER BY id`, [reportId]);
  const points = [];
  for (const run of runs) {
    for (const engine of run.engines) {
      const s = await summarize({ runId: run.id, entities, engine, tierMax: 1 });
      const c = s.counts;
      if (!c.ok) continue;
      points.push({
        runId: run.id,
        date: run.started_at,
        size: run.size,
        note: run.note,
        engine,
        models: s.models,
        answers: c.ok,
        neutral: c.neutral,
        discoveryN: s.self.mentionedNeutral,
        discovery: c.neutral ? s.self.mentionedNeutral / c.neutral : null,
        citedN: s.self.cited,
        cited: s.self.cited / c.ok,
        rank: s.self.rank,
        of: s.self.of,
      });
    }
  }
  return { runs, points };
}

// How consistently each pulse prompt names the brand on each engine, across
// every repeat and run. One miss is noise; a prompt that never names the
// brand over several readings is a stable gap.
export async function stability({ reportId, selfId }) {
  const rows = await query(
    `SELECT p.id AS prompt_id, p.text, p.kind, t.name AS topic, t.position, a.engine,
            count(*)::int AS readings, count(m.id)::int AS named
     FROM answers a JOIN runs r ON r.id = a.run_id
     JOIN prompts p ON p.id = a.prompt_id JOIN topics t ON t.id = p.topic_id
     LEFT JOIN answer_mentions m ON m.answer_id = a.id AND m.entity_id = $2
     WHERE r.report_id = $1 AND a.status = 'ok' AND p.tier = 1 AND p.active
     GROUP BY p.id, p.text, p.kind, t.name, t.position, a.engine
     ORDER BY t.position, p.id, a.engine`,
    [reportId, selfId],
  );
  return rows.map((r) => ({
    ...r,
    verdict: r.readings < 2 ? "single" : r.named === r.readings ? "always" : r.named === 0 ? "never" : "varies",
  }));
}
