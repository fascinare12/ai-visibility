#!/usr/bin/env node
import dotenv from "dotenv";
import { parseArgs } from "node:util";
import fs from "node:fs";
import { migrate, query, one, close, dbKind } from "./db.js";
import { exportBrand } from "./settings.js";
import { importOutcomes } from "./outcomes.js";
import { unsorted, previewSort, sortSites, siteModel, KINDS } from "./sitetypes.js";
import { readSite, previewCheck, checkClaims, checkModel } from "./factcheck.js";
import { analyze, digest, strategyModel, EST_STRATEGY_COST } from "./strategy.js";
import { importBrand, getReport } from "./brand.js";
import { promptsFor, preview, execute, rescore, SIZES } from "./run.js";
import { summarize, format, compareEngines, formatComparison } from "./report.js";
import { engines } from "./engines/index.js";
import { pending, assess, scoringModel, EST_PER_ANSWER } from "./assess.js";

// .env.local (written by Vercel) holds the hosted database address; .env holds
// engine keys. An empty DATABASE_URL= line in .env must not mask the real one.
dotenv.config({ path: [".env.local", ".env"], quiet: true });

const HELP = `
ai-visibility

  migrate                               Create or update database tables
  brand:import <file.json> [--force]    Load or update a brand profile from a file
  brand:export <slug> [file.json]       Write a brand's current settings to a file (default brands/<slug>.json)
  brands                                List brands and their reports
  run --brand <slug> [options]          Preview a run; add --yes to execute it
      --report <slug>                   Report plan (default: the brand's first)
      --size pulse|standard|full        How many prompts (default: pulse)
      --engines claude,chatgpt          Which engines (default: claude,chatgpt)
      --repeats <n>                     Times to ask each prompt (default: 1)
      --resume <run id>                 Continue a run, retrying failed answers
      --add-engines <a,b>               With --resume: add engines to that run
      --note "<text>"                   Label for the run
      --yes                             Spend the money and run it
  report --brand <slug> [--run <id>] [--by-engine]
                                        Summarize a run (default: the latest)
  runs --brand <slug>                   List past runs
  assess --brand <slug> [--run <id>] [--redo] [--yes]
                                        Score sentiment and check claims against verified facts
                                        (uses AI; previews the cost first)
  analyze --brand <slug> [--run <id>] [--yes]
                                        Write the strategic analysis and action list for a run
                                        (uses AI; previews the cost first)
  sources:sort --brand <slug> [--yes] [--redo]
                                        Sort cited websites that are neither yours nor a listed competitor's into
                                        other companies and generic kinds (uses AI; previews the cost)
  factcheck --brand <slug> [--yes] [--keep-pages]
                                        Read the brand's website (free), then check every claim the engines
                                        made against it and build the facts sheet (uses AI; previews the cost)
  outcomes:import <file.csv> --brand <slug> --source <name>
                                        Load monthly business totals (paid search, leads, quotes, orders)
  rescore --brand <slug>                Re-score stored answers after editing a brand profile (free)

Engines: ${Object.keys(engines).join(", ")}
`;

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    brand: { type: "string" },
    report: { type: "string" },
    size: { type: "string", default: "pulse" },
    engines: { type: "string", default: "claude,chatgpt" },
    repeats: { type: "string", default: "1" },
    resume: { type: "string" },
    "add-engines": { type: "string" },
    force: { type: "boolean", default: false },
    "keep-pages": { type: "boolean", default: false },
    note: { type: "string" },
    source: { type: "string" },
    run: { type: "string" },
    yes: { type: "boolean", default: false },
    redo: { type: "boolean", default: false },
    limit: { type: "string" },
    "by-engine": { type: "boolean", default: false },
  },
});
const [cmd, arg] = positionals;
const money = (n) => (n == null ? "n/a" : `$${n.toFixed(2)}`);
const need = (name) => {
  if (!opt[name]) throw new Error(`Missing --${name}`);
  return opt[name];
};

function printPreview(p, { brand, report }, size) {
  console.log(`\nRun preview · ${brand.name} · ${report.name} (${report.country}/${report.language}) · ${size}`);
  console.log(`  ${p.prompts} prompts across ${p.topics} topics (${p.neutral} neutral, ${p.branded} branded) × ${p.repeats} repeat(s)`);
  console.log(`\n  Engine     Model                 Calls   Est. each   Est. total`);
  for (const l of p.lines) {
    const flags = [l.verified ? "" : "rates unverified", l.missingKey ? `needs ${l.missingKey}` : ""].filter(Boolean).join("; ");
    console.log(
      `  ${l.label.padEnd(10)} ${l.model.padEnd(21)} ${String(l.calls).padStart(5)}   ${money(l.perCall).padStart(9)}   ${money(l.total).padStart(10)}${flags ? `   (${flags})` : ""}`,
    );
  }
  console.log(`\n  Total: ${p.totalCalls} calls, estimated ${money(p.total)}. Estimates are rough; actual cost is recorded per answer.`);
}

async function main() {
  switch (cmd) {
    case "migrate": {
      const n = await migrate();
      console.log(`Database ready (${await dbKind()}, ${n} statements).`);
      break;
    }
    case "brand:import": {
      if (!arg) throw new Error("Usage: brand:import <file.json>");
      await migrate();
      // Settings edited in the dashboard live in the database. Loading an older
      // file over them would undo those edits and retire prompts added there.
      const file = JSON.parse(fs.readFileSync(arg, "utf8"));
      const existing = await one(`SELECT profile FROM brands WHERE slug = $1`, [file.slug]);
      const edited = existing?.profile?.edited_at;
      if (edited && file.edited_at !== edited && !opt.force) {
        throw new Error(`${file.slug} was edited in the dashboard on ${edited.slice(0, 10)} and this file is older. Run "brand:export ${file.slug}" to refresh the file, or add --force to overwrite the dashboard edits.`);
      }
      const s = await importBrand(arg);
      console.log(`Imported ${s.slug}: ${s.entities} brands tracked, ${s.reports} report(s), ${s.topics} topics, ${s.added} prompts added, ${s.retired} retired.`);
      break;
    }
    case "brand:export": {
      if (!arg) throw new Error("Usage: brand:export <slug> [file.json]");
      const out = positionals[2] ?? `brands/${arg}.json`;
      fs.writeFileSync(out, JSON.stringify(await exportBrand(arg), null, 2) + "\n");
      console.log(`Wrote ${out}`);
      break;
    }
    case "brands": {
      const rows = await query(
        `SELECT b.slug, b.name, r.slug AS report, r.country, r.language,
                (SELECT count(*)::int FROM prompts p JOIN topics t ON t.id = p.topic_id WHERE t.report_id = r.id AND p.active) AS prompts
         FROM brands b LEFT JOIN reports r ON r.brand_id = b.id ORDER BY b.slug, r.id`,
      );
      for (const r of rows) console.log(`${r.slug.padEnd(16)} ${r.name.padEnd(28)} ${String(r.report ?? "-").padEnd(14)} ${r.country ?? ""}/${r.language ?? ""}  ${r.prompts ?? 0} prompts`);
      if (!rows.length) console.log("No brands yet.");
      break;
    }
    case "run": {
      const ctx = await getReport(need("brand"), opt.report);
      let size = opt.size;
      let engineIds = opt.engines.split(",").map((s) => s.trim()).filter(Boolean);
      let repeats = Math.max(1, parseInt(opt.repeats, 10) || 1);
      let addTo = null;
      if (opt.resume) {
        const prev = await one(`SELECT * FROM runs WHERE id = $1 AND report_id = $2`, [Number(opt.resume), ctx.report.id]);
        if (!prev) throw new Error(`Run ${opt.resume} does not belong to this report`);
        ({ size, repeats } = prev);
        engineIds = prev.engines;
        if (opt["add-engines"]) {
          // Add engines to an existing run so they compare side by side with the others.
          engineIds = opt["add-engines"].split(",").map((s) => s.trim()).filter((e) => e && !prev.engines.includes(e));
          if (!engineIds.length) throw new Error("Those engines are already in this run.");
          addTo = prev;
        }
      }
      const prompts = await promptsFor(ctx.report.id, size);
      if (!prompts.length) throw new Error("This report has no active prompts for that size.");
      const p = preview({ prompts, engineIds, repeats });
      printPreview(p, ctx, size);
      if (!opt.yes) {
        console.log(`\n  Nothing was sent. Add --yes to run it.`);
        break;
      }
      if (addTo) {
        await query(`UPDATE runs SET engines = $2::jsonb WHERE id = $1`, [addTo.id, JSON.stringify([...addTo.engines, ...engineIds])]);
      }
      let n = 0;
      const res = await execute({
        ...ctx, prompts, engineIds, repeats, size, note: opt.note,
        resumeRunId: opt.resume ? Number(opt.resume) : undefined,
        onProgress: (e) => {
          n++;
          const tag = e.ok ? "ok  " : "FAIL";
          console.log(`  [${n}] ${tag} ${e.engine.padEnd(8)} ${e.prompt.text.slice(0, 70)}${e.ok ? "" : `\n        ${String(e.error?.message ?? e.error).slice(0, 300)}`}`);
        },
      });
      console.log(`\nRun ${res.runId} finished${res.errors ? ` with ${res.errors} failed answer(s). Retry them with --resume ${res.runId} --yes` : ""}.`);
      console.log(format(await summarize({ runId: res.runId, entities: ctx.entities })));
      console.log(formatComparison(await compareEngines({ runId: res.runId, entities: ctx.entities })));
      break;
    }
    case "report": {
      const ctx = await getReport(need("brand"), opt.report);
      const run = opt.run
        ? await one(`SELECT * FROM runs WHERE id = $1 AND report_id = $2`, [Number(opt.run), ctx.report.id])
        : await one(`SELECT * FROM runs WHERE report_id = $1 ORDER BY id DESC LIMIT 1`, [ctx.report.id]);
      if (!run) throw new Error("No runs yet for this report.");
      console.log(format(await summarize({ runId: run.id, entities: ctx.entities })));
      console.log(formatComparison(await compareEngines({ runId: run.id, entities: ctx.entities })));
      if (opt["by-engine"]) {
        for (const e of run.engines) console.log(format(await summarize({ runId: run.id, entities: ctx.entities, engine: e })));
      }
      break;
    }
    case "runs": {
      const ctx = await getReport(need("brand"), opt.report);
      const rows = await query(
        `SELECT r.*, (SELECT count(*)::int FROM answers a WHERE a.run_id = r.id AND a.status = 'ok') AS ok,
                (SELECT coalesce(sum(cost_usd),0)::float FROM answers a WHERE a.run_id = r.id) AS cost
         FROM runs r WHERE r.report_id = $1 ORDER BY r.id`,
        [ctx.report.id],
      );
      for (const r of rows) console.log(`#${r.id}  ${new Date(r.started_at).toISOString().slice(0, 16)}  ${r.size.padEnd(8)} ${r.engines.join(",").padEnd(18)} ${r.status.padEnd(8)} ${r.ok} answers  ${money(r.cost)}  ${r.note ?? ""}`);
      if (!rows.length) console.log("No runs yet.");
      break;
    }
    case "assess": {
      await migrate();
      const ctx = await getReport(need("brand"), opt.report);
      const self = ctx.entities.find((e) => e.is_self);
      const all = await pending({ brandId: ctx.brand.id, selfId: self.id, runId: opt.run ? Number(opt.run) : undefined, redo: opt.redo });
      const todo = opt.limit ? all.slice(0, Math.max(1, parseInt(opt.limit, 10) || 1)) : all;
      const facts = ctx.brand.profile?.facts ?? [];
      console.log(`\nAssessment preview · ${ctx.brand.name}`);
      console.log(`  ${todo.length} answers name the brand and ${opt.redo ? "will be re-assessed" : "are not yet assessed"}`);
      console.log(`  Verified facts on file: ${facts.length}${facts.length ? "" : "  (every claim will come back unverified until facts are added)"}`);
      console.log(`  Model ${scoringModel()} · estimated $${(todo.length * EST_PER_ANSWER).toFixed(2)}`);
      if (!todo.length) break;
      if (!opt.yes) {
        console.log(`\n  Nothing was sent. Add --yes to run it.`);
        break;
      }
      const res = await assess({
        brand: ctx.brand, answers: todo,
        onProgress: (e) => console.log(e.ok ? `  ok   #${e.answer.id} ${e.answer.engine.padEnd(8)} ${e.out.sentiment.padEnd(8)} ${e.out.claims.length} claims` : `  FAIL #${e.answer.id} ${String(e.error?.message ?? e.error).slice(0, 300)}`),
      });
      console.log(`\nAssessed ${res.done} answers${res.failed ? `, ${res.failed} failed` : ""}. Actual cost $${res.cost.toFixed(2)}.`);
      break;
    }
    case "analyze": {
      await migrate();
      const ctx = await getReport(need("brand"), opt.report);
      const run = opt.run
        ? await one(`SELECT * FROM runs WHERE id = $1 AND report_id = $2`, [Number(opt.run), ctx.report.id])
        : await one(`SELECT * FROM runs WHERE report_id = $1 ORDER BY id DESC LIMIT 1`, [ctx.report.id]);
      if (!run) throw new Error("No run to analyze.");
      const d = await digest({ ...ctx, run });
      console.log(`\nAnalysis preview · ${ctx.brand.name} · run #${run.id}`);
      console.log(`  Reads ${d.prompts.length} prompts across ${Object.keys(d.engines).length} engines, ${d.claims_engines_make_about_brand.length} claims, ${d.sites_cited_when_brand_is_left_out.length + d.sites_cited_when_brand_is_named.length} sites`);
      console.log(`  Data sent: about ${Math.round(JSON.stringify(d).length / 4000)}k tokens · model ${strategyModel()} · estimated $${EST_STRATEGY_COST.toFixed(2)}`);
      if (!opt.yes) {
        console.log(`\n  Nothing was sent. Add --yes to run it.`);
        break;
      }
      const res = await analyze({ ...ctx, run });
      console.log(`\nWrote ${res.findings} findings and ${res.actions} actions. Actual cost $${res.cost.toFixed(2)}.`);
      break;
    }
    case "sources:sort": {
      await migrate();
      const ctx = await getReport(need("brand"), opt.report);
      const list = await unsorted(ctx.brand, ctx.entities, opt.redo);
      const p = previewSort(list);
      console.log(`Website sorting preview · ${ctx.brand.name}`);
      console.log(`  ${p.sites} websites to sort · ${p.calls} call(s) · model ${siteModel()} · estimated $${p.est.toFixed(2)}`);
      if (!p.sites) break;
      if (!opt.yes) { console.log(`\n  Nothing was sent. Add --yes to run it.`); break; }
      const res = await sortSites(ctx.brand, ctx.entities, list, (n, d) => console.log(`  sorted ${n} of ${d}`));
      for (const [k, label] of Object.entries(KINDS)) console.log(`  ${String(res.tally[k] ?? 0).padStart(4)}  ${label}`);
      console.log(`Actual cost $${res.cost.toFixed(2)}.`);
      break;
    }
    case "factcheck": {
      await migrate();
      const ctx = await getReport(need("brand"), opt.report);
      if (!opt["keep-pages"]) {
        process.stdout.write(`Reading ${ctx.brand.website} `);
        const site = await readSite(ctx.brand, ctx.report.language, () => process.stdout.write("."));
        console.log(`\n  ${site.read} pages read of ${site.listed} listed (${Math.round(site.chars / 1000)}k characters). No cost.`);
      }
      const p = await previewCheck(ctx.brand.id);
      console.log(`\nWebsite check preview · ${ctx.brand.name}`);
      console.log(`  ${p.claims} distinct claims against ${p.pages} website pages${p.pagesStored > p.pages ? ` (${p.pagesStored - p.pages} further pages left out to stay within size)` : ""}`);
      console.log(`  ${p.calls} calls · about ${Math.round(p.siteTokens / 1000)}k tokens of website text · model ${checkModel()} · estimated $${p.est.toFixed(2)}`);
      if (!opt.yes) {
        console.log(`\n  Nothing was sent. Add --yes --keep-pages to run it on the pages just read.`);
        break;
      }
      const res = await checkClaims(ctx.brand, (n, d) => console.log(`  checked ${n} of ${d} claims`));
      console.log(`\nMatches the website: ${res.tally.matches} · conflicts with it: ${res.tally.conflicts} · not found on it: ${res.tally.not_found}`);
      console.log(`Facts sheet: ${res.facts} facts from the website${res.confirmedKept ? `, plus ${res.confirmedKept} confirmed by hand` : ""}. Website disagrees with itself on ${res.conflicts} topic(s).`);
      console.log(`Actual cost $${res.cost.toFixed(2)}.`);
      break;
    }
    case "outcomes:import": {
      if (!arg) throw new Error("Usage: outcomes:import <file.csv> --brand <slug> --source <name>");
      await migrate();
      const ctx = await getReport(need("brand"), opt.report);
      const res = await importOutcomes({ brandId: ctx.brand.id, source: opt.source ?? "csv", csv: fs.readFileSync(arg, "utf8") });
      console.log(`Loaded ${res.saved} rows from ${opt.source ?? "csv"} (${res.metrics.join(", ")}).`);
      break;
    }
    case "rescore": {
      const ctx = await getReport(need("brand"), opt.report);
      const n = await rescore({ reportId: ctx.report.id, entities: ctx.entities });
      console.log(`Re-scored ${n} stored answers. No engines were called.`);
      break;
    }
    default:
      console.log(HELP);
      if (cmd && !Object.keys(SIZES).includes(cmd)) process.exitCode = 1;
  }
}

main()
  .catch((err) => {
    console.error(`Error: ${err.message}`);
    process.exitCode = 1;
  })
  .finally(close);
