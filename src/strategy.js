// Strategic analysis and action list, written by AI from one run's stored
// data. Nothing new is asked of the answer engines; this reads what a run
// already collected. It costs a little, so it is previewed like a run.
import Anthropic from "@anthropic-ai/sdk";
import { query, one } from "./db.js";
import { ownsDomain } from "./analyze.js";

export const strategyModel = () => process.env.STRATEGY_MODEL || "claude-opus-5-5";
export const EST_STRATEGY_COST = 0.6;
const RATES = { inputPerMTok: 4, outputPerMTok: 20 };

export const ACTION_TYPES = {
  create_content: "Create content",
  improve_page: "Improve an existing page",
  third_party: "Influence a third-party source",
  fix_fact: "Correct a fact",
  technical: "Technical",
  other: "Other",
};
export const PRIORITIES = ["high", "medium", "low"];
export const STATUSES = { open: "Open", in_progress: "In progress", done: "Done", dismissed: "Dismissed" };

// Everything the writer is allowed to know, as plain data.
export async function digest({ brand, report, run, entities }) {
  const self = entities.find((e) => e.is_self);
  const answers = await query(
    `SELECT a.id, a.engine, a.status, a.prompt_id, p.text AS prompt, p.kind, t.name AS topic
     FROM answers a JOIN prompts p ON p.id = a.prompt_id JOIN topics t ON t.id = p.topic_id
     WHERE a.run_id = $1 ORDER BY t.position, p.id, a.engine`,
    [run.id],
  );
  const mentions = await query(
    `SELECT m.answer_id, e.name, e.is_self FROM answer_mentions m JOIN entities e ON e.id = m.entity_id
     JOIN answers a ON a.id = m.answer_id WHERE a.run_id = $1`,
    [run.id],
  );
  const cited = await query(
    `SELECT s.answer_id, s.domain FROM answer_sources s JOIN answers a ON a.id = s.answer_id
     WHERE a.run_id = $1 AND s.cited GROUP BY s.answer_id, s.domain`,
    [run.id],
  );
  const assessed = await query(
    `SELECT x.sentiment, x.claims, a.engine FROM answer_assessments x JOIN answers a ON a.id = x.answer_id WHERE a.run_id = $1`,
    [run.id],
  );
  const ownerOf = (domain) => entities.find((e) => ownsDomain(e, domain))?.name ?? null;
  const by = (rows, id) => rows.filter((r) => r.answer_id === id);

  const prompts = new Map();
  const engines = {};
  const domains = new Map();
  for (const a of answers) {
    const p = prompts.get(a.prompt_id) ?? { id: a.prompt_id, topic: a.topic, kind: a.kind, text: a.prompt, engines: {} };
    prompts.set(a.prompt_id, p);
    const e = (engines[a.engine] ??= { answers: 0, neutral: 0, named_on_neutral: 0, cited_brand_site: 0, no_answer: 0, sentiment: {} });
    if (a.status !== "ok") {
      p.engines[a.engine] = { status: a.status };
      if (a.status === "no_answer") e.no_answer++;
      continue;
    }
    const m = by(mentions, a.id);
    const named = m.some((x) => x.is_self);
    const others = m.filter((x) => !x.is_self).map((x) => x.name);
    const cites = by(cited, a.id).map((x) => x.domain);
    const citedSelf = cites.some((d) => ownsDomain(self, d));
    p.engines[a.engine] = { named_brand: named, competitors_named: others, cited_brand_site: citedSelf, cited_sites: cites.slice(0, 8) };
    e.answers++;
    if (a.kind === "neutral") { e.neutral++; if (named) e.named_on_neutral++; }
    if (citedSelf) e.cited_brand_site++;
    for (const d of cites) {
      const x = domains.get(d) ?? { site: d, owner: ownerOf(d), cited_with_brand: 0, cited_without_brand: 0, engines: new Set(), prompt_ids: new Set() };
      if (named) x.cited_with_brand++;
      else if (others.length) { x.cited_without_brand++; x.prompt_ids.add(a.prompt_id); }
      x.engines.add(a.engine);
      domains.set(d, x);
    }
  }
  for (const x of assessed) engines[x.engine].sentiment[x.sentiment] = (engines[x.engine].sentiment[x.sentiment] ?? 0) + 1;

  const claims = new Map();
  for (const x of assessed) {
    for (const c of x.claims ?? []) {
      const k = c.claim.toLowerCase();
      const v = claims.get(k) ?? { claim: c.claim, verdict: c.verdict, engines: new Set(), times: 0 };
      v.engines.add(x.engine);
      v.times++;
      claims.set(k, v);
    }
  }
  const flat = (x) => ({ ...x, engines: [...x.engines], ...(x.prompt_ids ? { prompt_ids: [...x.prompt_ids] } : {}) });
  const sites = [...domains.values()].map(flat);

  return {
    brand: { name: brand.name, website: brand.website, about: brand.profile?.notes ?? null, verified_facts: brand.profile?.facts ?? [] },
    report: { name: report.name, question: report.question, market: `${report.country}/${report.language}` },
    run: { id: run.id, date: new Date(run.started_at).toISOString().slice(0, 10), size: run.size, repeats: run.repeats },
    competitors_tracked: entities.filter((e) => !e.is_self).map((e) => e.name),
    engines,
    prompts: [...prompts.values()],
    sites_cited_when_brand_is_left_out: sites.filter((s) => s.cited_without_brand > s.cited_with_brand).sort((a, b) => b.cited_without_brand - a.cited_without_brand).slice(0, 30),
    sites_cited_when_brand_is_named: sites.filter((s) => s.cited_with_brand >= s.cited_without_brand && s.cited_with_brand > 0).sort((a, b) => b.cited_with_brand - a.cited_with_brand).slice(0, 20),
    claims_engines_make_about_brand: [...claims.values()].map(flat).sort((a, b) => (a.verdict === "contradicted" ? -1 : 0) - (b.verdict === "contradicted" ? -1 : 0) || b.times - a.times).slice(0, 150),
  };
}

const str = { type: "string" };
const arr = (items) => ({ type: "array", items });
const obj = (properties) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const evidence = { engines: arr(str), prompt_ids: arr({ type: "integer" }), sites: arr(str) };
const SCHEMA = obj({
  headline: str,
  summary: str,
  limits: str,
  findings: arr(obj({ title: str, detail: str, ...evidence })),
  actions: arr(obj({
    title: str,
    type: { type: "string", enum: Object.keys(ACTION_TYPES) },
    priority: { type: "string", enum: PRIORITIES },
    why: str,
    how: str,
    target: str,
    ...evidence,
  })),
});

function instructions(d, skip) {
  return `You are writing the strategic read-out of an AI-visibility audit for ${d.brand.name}. The audit asked a fixed set of buyer prompts to several AI answer engines and recorded, for each answer, whether it named the brand, which tracked competitors it named, and which websites it cited. The reader is the person responsible for the brand's marketing. They are not technical and want to know what is happening, why, and what to do about it.

Everything you may use is in the data the user sends. Work only from it:
- Every finding and every action must point at its evidence: the engines, the prompt ids and the sites it rests on, taken from the data. Never cite a prompt id or site that is not in the data.
- Do not bring in outside knowledge about the brand, its competitors or its market, and do not guess at page contents you have not been shown. You can say a site was cited; you cannot say what the page says.
- The engines behave differently, and that difference is usually the story. Read each engine on its own before blending anything. Say which engines a finding applies to.
- "Neutral" prompts do not name the brand; they measure whether a buyer who has never heard of it would be told about it. "Branded" prompts name it; they measure what is said about it.
- Give counts as counts ("named in 1 of 14 neutral answers"), not only percentages.
- The claims list is what engines stated about the brand. A claim marked "unverified" has not been checked by the company; conflicting claims (different numbers for the same thing) are worth flagging so the company can settle the fact and correct its sources.

What to write:
- headline: one sentence that states the single most important thing.
- summary: one paragraph, plain words, for someone who reads nothing else.
- limits: one or two sentences on what this run cannot tell them (how many readings per prompt, any engine with missing answers, an empty facts sheet).
- findings: 5 to 8, most important first. Each has a short title and a detail paragraph that explains what was observed and why it matters.
- actions: 8 to 14 concrete things to do, most valuable first. Each has:
  - title: an instruction starting with a verb.
  - type: create_content (a new page or article on the brand's own site), improve_page (change something that exists on its site), third_party (get listed, corrected or covered on a site the engines cite), fix_fact (settle and correct a fact the engines get inconsistent), technical, or other.
  - priority: high, medium or low. High means it addresses a gap seen across several prompts or on an engine where the brand is nearly absent.
  - why: the evidence, in one or two sentences with counts.
  - how: what doing it involves, specifically enough to hand to a writer or an agency.
  - target: the page topic, or the third-party site, the action is aimed at.
${skip.length ? `\nThese actions are already tracked. Do not propose them again:\n${skip.map((t) => `- ${t}`).join("\n")}\n` : ""}`;
}

// Calls the model and returns the analysis without saving it.
export async function write(d, skip = []) {
  const client = new Anthropic();
  const res = await client.messages
    .stream({
      model: strategyModel(),
      max_tokens: 32000,
      thinking: { type: "adaptive" },
      output_config: { effort: "high", format: { type: "json_schema", schema: SCHEMA } },
      system: instructions(d, skip),
      messages: [{ role: "user", content: `<audit_data>\n${JSON.stringify(d)}\n</audit_data>` }],
    })
    .finalMessage();
  if (res.stop_reason === "refusal") throw new Error("The model declined to write this analysis.");
  if (res.stop_reason === "max_tokens") throw new Error("The analysis was cut off before it finished. Try again.");
  const out = JSON.parse(res.content.filter((b) => b.type === "text").map((b) => b.text).join(""));

  // Drop any evidence that is not in the data.
  const ids = new Set(d.prompts.map((p) => p.id));
  const engines = new Set(Object.keys(d.engines));
  const clean = (x) => ({ ...x, prompt_ids: (x.prompt_ids ?? []).filter((i) => ids.has(i)), engines: (x.engines ?? []).filter((e) => engines.has(e)) });
  out.findings = out.findings.map(clean);
  out.actions = out.actions.map(clean);
  const cost = (res.usage.input_tokens / 1e6) * RATES.inputPerMTok + (res.usage.output_tokens / 1e6) * RATES.outputPerMTok;
  return { out, cost, model: res.model };
}

// Writes and saves the analysis for a run, and refreshes the action list.
// Actions someone has started, finished or dismissed are kept; untouched
// ones from earlier analyses of the same report are replaced.
export async function analyze({ brand, report, run, entities }) {
  const kept = await query(
    `SELECT title FROM actions WHERE brand_id = $1 AND report_id = $2 AND (status <> 'open' OR source = 'manual')`,
    [brand.id, report.id],
  );
  const d = await digest({ brand, report, run, entities });
  const { out, cost, model } = await write(d, kept.map((k) => k.title));
  const { actions, ...content } = out;
  const row = await one(
    `INSERT INTO analyses (brand_id, report_id, run_id, content, model, cost_usd) VALUES ($1,$2,$3,$4::jsonb,$5,$6) RETURNING id`,
    [brand.id, report.id, run.id, JSON.stringify(content), model, cost],
  );
  await query(`DELETE FROM actions WHERE brand_id = $1 AND report_id = $2 AND status = 'open' AND source = 'analysis'`, [brand.id, report.id]);
  for (const [i, a] of actions.entries()) {
    await query(
      `INSERT INTO actions (brand_id, report_id, run_id, analysis_id, position, title, type, priority, why, how, target, evidence, source)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,'analysis')`,
      [brand.id, report.id, run.id, row.id, i, a.title, a.type, a.priority, a.why, a.how, a.target,
        JSON.stringify({ engines: a.engines, prompt_ids: a.prompt_ids, sites: a.sites })],
    );
  }
  return { id: row.id, cost, findings: content.findings.length, actions: actions.length };
}

export async function latestAnalysis(reportId, runId) {
  return (
    (runId && (await one(`SELECT * FROM analyses WHERE report_id = $1 AND run_id = $2 ORDER BY id DESC LIMIT 1`, [reportId, runId]))) ||
    (await one(`SELECT * FROM analyses WHERE report_id = $1 ORDER BY id DESC LIMIT 1`, [reportId]))
  );
}

export async function listActions(reportId) {
  return query(
    `SELECT * FROM actions WHERE report_id = $1
     ORDER BY CASE status WHEN 'in_progress' THEN 0 WHEN 'open' THEN 1 WHEN 'done' THEN 2 ELSE 3 END,
              CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, position, id`,
    [reportId],
  );
}

// Status, notes and priority edits from the Actions tab, plus one optional new action.
export async function saveActions(brand, report, form) {
  const text = (k) => (form.get(k) ?? "").toString().trim();
  let changed = 0;
  for (const a of await query(`SELECT id, status, notes, priority FROM actions WHERE report_id = $1`, [report.id])) {
    if (!form.has(`status_${a.id}`)) continue;
    const status = STATUSES[text(`status_${a.id}`)] ? text(`status_${a.id}`) : a.status;
    const priority = PRIORITIES.includes(text(`priority_${a.id}`)) ? text(`priority_${a.id}`) : a.priority;
    const notes = text(`notes_${a.id}`) || null;
    if (status !== a.status || notes !== (a.notes ?? null) || priority !== a.priority) {
      await query(`UPDATE actions SET status = $2, notes = $3, priority = $4, updated_at = now() WHERE id = $1`, [a.id, status, notes, priority]);
      changed++;
    }
  }
  let added = 0;
  if (text("new_title")) {
    await query(
      `INSERT INTO actions (brand_id, report_id, position, title, type, priority, why, how, target, evidence, source)
       VALUES ($1,$2,999,$3,$4,$5,$6,$7,$8,'{}'::jsonb,'manual')`,
      [brand.id, report.id, text("new_title"), ACTION_TYPES[text("new_type")] ? text("new_type") : "other",
        PRIORITIES.includes(text("new_priority")) ? text("new_priority") : "medium", text("new_why") || null, text("new_how") || null, text("new_target") || null],
    );
    added = 1;
  }
  return `Saved. ${changed} action(s) updated${added ? ", 1 added" : ""}.`;
}

const cell = (v) => {
  const s = v == null ? "" : String(v);
  // A leading =, +, - or @ would be read as a formula by a spreadsheet.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

export function actionsCsv(actions) {
  const head = ["Priority", "Status", "Type", "Action", "Target", "Why", "How", "Engines", "Sites", "Notes", "Source", "Added", "Updated"];
  const rows = actions.map((a) => [
    a.priority, STATUSES[a.status] ?? a.status, ACTION_TYPES[a.type] ?? a.type, a.title, a.target, a.why, a.how,
    (a.evidence?.engines ?? []).join(", "), (a.evidence?.sites ?? []).join(", "), a.notes,
    a.source === "manual" ? "Added by hand" : `Analysis of run #${a.run_id}`,
    new Date(a.created_at).toISOString().slice(0, 10), new Date(a.updated_at).toISOString().slice(0, 10),
  ]);
  return "﻿" + [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
