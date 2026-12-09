import { query, one } from "./db.js";
import { getEngine, missingKey } from "./engines/index.js";
import { estimate, costOf } from "./pricing.js";
import { findMentions, dedupeSources, markTextCitations } from "./analyze.js";

export const SIZES = { pulse: 1, standard: 2, full: 3 };

export async function promptsFor(reportId, size) {
  const tier = SIZES[size];
  if (!tier) throw new Error(`Unknown size "${size}". Use: ${Object.keys(SIZES).join(", ")}`);
  return query(
    `SELECT p.id, p.text, p.kind, p.tier, t.name AS topic
     FROM prompts p JOIN topics t ON t.id = p.topic_id
     WHERE t.report_id = $1 AND p.active AND p.tier <= $2
     ORDER BY t.position, p.id`,
    [reportId, tier],
  );
}

// What a run would do and roughly cost. Nothing is sent to any engine here.
export function preview({ prompts, engineIds, repeats }) {
  const calls = prompts.length * repeats;
  const lines = engineIds.map((id) => {
    const e = getEngine(id);
    const est = estimate(id, calls);
    return { id, label: e.label, model: e.model(), calls, ...est, missingKey: missingKey(e) };
  });
  return {
    prompts: prompts.length,
    neutral: prompts.filter((p) => p.kind === "neutral").length,
    branded: prompts.filter((p) => p.kind === "branded").length,
    topics: new Set(prompts.map((p) => p.topic)).size,
    repeats,
    totalCalls: calls * engineIds.length,
    total: lines.reduce((s, l) => s + (l.total ?? 0), 0),
    lines,
  };
}

async function pool(items, limit, fn) {
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) await fn(items[i++]);
    }),
  );
}

async function saveAnswer({ runId, job, engine, entities, country, language, onProgress }) {
  const started = Date.now();
  let row;
  try {
    const r = await engine.ask(job.prompt.text, { country, language });
    const usage = { inputTokens: r.inputTokens, outputTokens: r.outputTokens, searches: r.searches };
    const status = r.noAnswer ? "no_answer" : r.stopReason === "refusal" ? "refused" : "ok";
    row = await one(
      `INSERT INTO answers (run_id, prompt_id, engine, model, repeat_idx, status, text, raw, input_tokens, output_tokens, searches, cost_usd, latency_ms)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13) RETURNING id`,
      [runId, job.prompt.id, engine.id, r.model ?? engine.model(), job.repeat, status, r.text, JSON.stringify(r.raw ?? []),
       usage.inputTokens ?? 0, usage.outputTokens ?? 0, usage.searches ?? 0, r.costUsd ?? costOf(engine.id, usage), Date.now() - started],
    );
    for (const s of markTextCitations(dedupeSources(r.sources ?? []), r.text)) {
      await query(`INSERT INTO answer_sources (answer_id, url, domain, title, cited) VALUES ($1,$2,$3,$4,$5)`, [
        row.id, s.url, s.domain, s.title, s.cited,
      ]);
    }
    for (const m of findMentions(r.text ?? "", entities)) {
      await query(`INSERT INTO answer_mentions (answer_id, entity_id, count, first_pos) VALUES ($1,$2,$3,$4)`, [
        row.id, m.entityId, m.count, m.firstPos,
      ]);
    }
    onProgress?.({ ok: true, engine: engine.id, prompt: job.prompt });
  } catch (err) {
    await query(
      `INSERT INTO answers (run_id, prompt_id, engine, model, repeat_idx, status, error, latency_ms)
       VALUES ($1,$2,$3,$4,$5,'error',$6,$7)`,
      [runId, job.prompt.id, engine.id, engine.model(), job.repeat, String(err?.message ?? err).slice(0, 2000), Date.now() - started],
    );
    onProgress?.({ ok: false, engine: engine.id, prompt: job.prompt, error: err });
  }
}

// Starts a run, or continues one (resumeRunId): answers already stored as ok
// are skipped, and earlier errors are retried.
export async function execute({ report, entities, prompts, engineIds, repeats, size, note, resumeRunId, concurrency = 4, onProgress }) {
  for (const id of engineIds) {
    const key = missingKey(getEngine(id));
    if (key) throw new Error(`${getEngine(id).label} needs ${key} in .env`);
  }
  const p = preview({ prompts, engineIds, repeats });
  const run = resumeRunId
    ? await one(`UPDATE runs SET status = 'running', finished_at = NULL WHERE id = $1 RETURNING id`, [resumeRunId])
    : await one(
        `INSERT INTO runs (report_id, size, engines, repeats, est_cost_usd, note) VALUES ($1,$2,$3::jsonb,$4,$5,$6) RETURNING id`,
        [report.id, size, JSON.stringify(engineIds), repeats, p.total, note ?? null],
      );
  if (!run) throw new Error(`No run ${resumeRunId} to resume`);

  await query(`DELETE FROM answers WHERE run_id = $1 AND status = 'error'`, [run.id]);
  const done = new Set(
    (await query(`SELECT prompt_id, engine, repeat_idx FROM answers WHERE run_id = $1`, [run.id])).map(
      (a) => `${a.prompt_id}|${a.engine}|${a.repeat_idx}`,
    ),
  );

  for (const id of engineIds) {
    const engine = getEngine(id);
    const jobs = [];
    for (const prompt of prompts) {
      for (let repeat = 0; repeat < repeats; repeat++) {
        if (!done.has(`${prompt.id}|${id}|${repeat}`)) jobs.push({ prompt, repeat });
      }
    }
    await pool(jobs, concurrency, (job) =>
      saveAnswer({ runId: run.id, job, engine, entities, country: report.country, language: report.language, onProgress }),
    );
  }

  const errors = await one(`SELECT count(*)::int AS n FROM answers WHERE run_id = $1 AND status = 'error'`, [run.id]);
  await query(`UPDATE runs SET status = $2, finished_at = now() WHERE id = $1`, [run.id, errors.n ? "partial" : "done"]);
  return { runId: run.id, errors: errors.n };
}

// Re-applies the current scoring rules and brand profile to answers already
// stored, so changing aliases or domains never requires paying for a new run.
export async function rescore({ reportId, entities }) {
  const answers = await query(
    `SELECT a.id, a.text FROM answers a JOIN runs r ON r.id = a.run_id WHERE r.report_id = $1 AND a.status = 'ok'`,
    [reportId],
  );
  for (const a of answers) {
    const sources = await query(`SELECT id, domain, cited FROM answer_sources WHERE answer_id = $1`, [a.id]);
    const marked = markTextCitations(sources, a.text);
    for (const [i, s] of marked.entries()) {
      if (s.cited && !sources[i].cited) await query(`UPDATE answer_sources SET cited = true WHERE id = $1`, [s.id]);
    }
    await query(`DELETE FROM answer_mentions WHERE answer_id = $1`, [a.id]);
    for (const m of findMentions(a.text ?? "", entities)) {
      await query(`INSERT INTO answer_mentions (answer_id, entity_id, count, first_pos) VALUES ($1,$2,$3,$4)`, [
        a.id, m.entityId, m.count, m.firstPos,
      ]);
    }
  }
  return answers.length;
}
