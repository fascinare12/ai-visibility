// Read-only queries for the dashboard. All scoring lives in src/report.js so
// the website and the command line always show the same numbers.
import { query, one } from "../src/db.js";
import { summarize, compareEngines } from "../src/report.js";
import { cookies } from "next/headers";
import { COOKIE, VIEW_COOKIE, sessionOk, readView } from "./auth.js";

// Who is looking: the owner, or someone with a view-only link to one brand.
// A viewer whose link has been turned off, or who asks for another brand,
// gets nothing.
async function viewerFor(brand) {
  const jar = await cookies();
  if (sessionOk(jar.get(COOKIE)?.value)) return { viewer: false, ok: true };
  const view = readView(jar.get(VIEW_COOKIE)?.value);
  if (!view) return { viewer: false, ok: true };
  if (view.slug !== brand.slug) return { viewer: true, ok: false };
  const live = await one(`SELECT 1 AS x FROM share_links WHERE id = $1 AND brand_id = $2 AND revoked_at IS NULL`, [view.linkId, brand.id]);
  return { viewer: true, ok: Boolean(live) };
}

export async function listBrands() {
  return query(`SELECT slug, name FROM brands ORDER BY name`);
}

// Resolves the brand, report and run a page is showing from its URL.
export async function loadContext(brandSlug, { report: reportSlug, run: runId } = {}) {
  const brand = await one(`SELECT * FROM brands WHERE slug = $1`, [brandSlug]);
  if (!brand) return null;
  const who = await viewerFor(brand);
  if (!who.ok) return null;
  const reports = await query(`SELECT * FROM reports WHERE brand_id = $1 ORDER BY id`, [brand.id]);
  const report = reports.find((r) => r.slug === reportSlug) ?? reports[0] ?? null;
  const entities = await query(`SELECT * FROM entities WHERE brand_id = $1 ORDER BY is_self DESC, id`, [brand.id]);
  const runs = report
    ? await query(
        `SELECT r.id, r.size, r.engines, r.repeats, r.status, r.note, r.started_at,
                (SELECT count(*)::int FROM answers a WHERE a.run_id = r.id AND a.status = 'ok') AS ok
         FROM runs r WHERE r.report_id = $1 ORDER BY r.id DESC`,
        [report.id],
      )
    : [];
  const run = runs.find((r) => String(r.id) === String(runId)) ?? runs[0] ?? null;
  return { brand, reports, report, entities, runs, run, viewer: who.viewer };
}

export async function loadOverview(ctx, engine) {
  const engines = ctx.run.engines;
  const picked = engines.includes(engine) ? engine : undefined;
  const [summary, comparison] = await Promise.all([
    summarize({ runId: ctx.run.id, entities: ctx.entities, engine: picked }),
    compareEngines({ runId: ctx.run.id, entities: ctx.entities }),
  ]);
  return { summary, comparison, engine: picked };
}

export async function loadAnswers(ctx) {
  const self = ctx.entities.find((e) => e.is_self);
  const answers = await query(
    `SELECT a.id, a.engine, a.model, a.status, a.text, a.error, a.repeat_idx,
            p.id AS prompt_id, p.text AS prompt, p.kind, t.name AS topic, t.position
     FROM answers a JOIN prompts p ON p.id = a.prompt_id JOIN topics t ON t.id = p.topic_id
     WHERE a.run_id = $1 ORDER BY t.position, p.id, a.engine, a.repeat_idx`,
    [ctx.run.id],
  );
  const mentions = await query(
    `SELECT m.answer_id, e.name, e.is_self FROM answer_mentions m
     JOIN entities e ON e.id = m.entity_id JOIN answers a ON a.id = m.answer_id
     WHERE a.run_id = $1 ORDER BY m.first_pos`,
    [ctx.run.id],
  );
  const cited = await query(
    `SELECT s.answer_id, s.domain FROM answer_sources s JOIN answers a ON a.id = s.answer_id
     WHERE a.run_id = $1 AND s.cited GROUP BY s.answer_id, s.domain`,
    [ctx.run.id],
  );
  const byAnswer = (rows, id) => rows.filter((r) => r.answer_id === id);
  const prompts = new Map();
  for (const a of answers) {
    const p = prompts.get(a.prompt_id) ?? { id: a.prompt_id, text: a.prompt, kind: a.kind, topic: a.topic, answers: [] };
    const m = byAnswer(mentions, a.id);
    p.answers.push({
      ...a,
      mentionsSelf: m.some((x) => x.is_self),
      others: m.filter((x) => !x.is_self).map((x) => x.name),
      citedDomains: byAnswer(cited, a.id).map((x) => x.domain),
    });
    prompts.set(a.prompt_id, p);
  }
  return { selfName: self.name, prompts: [...prompts.values()] };
}
