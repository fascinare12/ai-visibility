import { notFound } from "next/navigation";
import { listBrands, loadContext } from "../../../lib/data.js";
import { latestAnalysis, listActions, EST_STRATEGY_COST } from "../../../src/strategy.js";
import { Header, Filters, Empty } from "../../ui.js";

export const dynamic = "force-dynamic";

export function Evidence({ slug, report, runId, e }) {
  const prompts = e?.prompt_ids ?? [];
  const sites = e?.sites ?? [];
  const engines = e?.engines ?? [];
  if (!prompts.length && !sites.length && !engines.length) return null;
  return (
    <div className="muted evidence">
      {engines.length ? <span>Engines: {engines.join(", ")}. </span> : null}
      {prompts.length ? (
        <span>
          Prompts:{" "}
          {prompts.map((id, i) => (
            <span key={id}>{i ? ", " : ""}<a href={`/${slug}/topics?report=${report}&run=${runId}&open=${id}#p${id}`}>#{id}</a></span>
          ))}
          .{" "}
        </span>
      ) : null}
      {sites.length ? <span>Sites: {sites.join(", ")}.</span> : null}
    </div>
  );
}

export default async function Strategy({ params, searchParams }) {
  const { brand: slug } = await params;
  const sp = await searchParams;
  const [ctx, brands] = await Promise.all([loadContext(slug, sp), listBrands()]);
  if (!ctx) notFound();
  if (!ctx.run) return <Empty ctx={ctx} brands={brands} />;

  const [analysis, actions] = await Promise.all([latestAnalysis(ctx.report.id, ctx.run.id), listActions(ctx.report.id)]);
  const c = analysis?.content;
  const stale = analysis && analysis.run_id !== ctx.run.id;
  const canWrite = Boolean(process.env.ANTHROPIC_API_KEY);
  const viewer = ctx.viewer;
  const open = actions.filter((a) => a.status === "open" || a.status === "in_progress");
  const cost = `about $${EST_STRATEGY_COST.toFixed(2)}`;

  const WriteButton = ({ label }) =>
    viewer ? null : canWrite ? (
      <form method="post" action={`/api/brands/${slug}/analysis`}>
        <input type="hidden" name="report" value={ctx.report.slug} />
        <input type="hidden" name="run" value={ctx.run.id} />
        <button type="submit">{label} ({cost})</button>
        <span className="muted" style={{ marginLeft: 10 }}>Takes one to two minutes. Keep the page open.</span>
      </form>
    ) : (
      <p className="muted">Writing an analysis needs the Anthropic key in this site's settings, or run it from the command line: analyze --brand {slug} --run {ctx.run.id}</p>
    );

  return (
    <main>
      <Header ctx={ctx} tab="strategy" brands={brands} />
      <Filters ctx={ctx} showEngine={false} />
      {sp.error ? <p className="warn" style={{ marginBottom: 16 }}>{sp.error}</p> : null}

      {!c ? (
        <section className="card">
          <h2>No analysis yet</h2>
          <p className="sub">
            An analysis reads this run's stored answers and writes what is happening, why, and what to do. It asks nothing new of the answer engines.
          </p>
          <WriteButton label="Write the analysis for this run" />
        </section>
      ) : (
        <>
          {stale ? (
            <p className="warn" style={{ marginBottom: 16 }}>This analysis was written from run #{analysis.run_id}, not the run selected above.</p>
          ) : null}
          <section className="card">
            <p className="muted" style={{ margin: 0 }}>
              Run #{analysis.run_id} · written {new Date(analysis.created_at).toISOString().slice(0, 10)} by {analysis.model} · cost ${Number(analysis.cost_usd ?? 0).toFixed(2)}
            </p>
            <h2 className="headline">{c.headline}</h2>
            <p>{c.summary}</p>
            <p className="muted"><strong>What this run cannot tell you.</strong> {c.limits}</p>
          </section>

          <section className="card">
            <h2>Findings</h2>
            {c.findings.map((f, i) => (
              <div key={i} className="finding">
                <strong>{i + 1}. {f.title}</strong>
                <p>{f.detail}</p>
                <Evidence slug={slug} report={ctx.report.slug} runId={analysis.run_id} e={f} />
              </div>
            ))}
          </section>

          <section className="card">
            <h2>What to do</h2>
            <p className="sub">
              {open.length} action{open.length === 1 ? "" : "s"} open or in progress. <a href={`/${slug}/actions?report=${ctx.report.slug}`}>Open the action list</a> to track status or export it.
            </p>
            <ol>
              {open.slice(0, 6).map((a) => <li key={a.id}><strong>{a.title}</strong> <span className="pill">{a.priority}</span></li>)}
            </ol>
          </section>

          {viewer ? null : <section className="card">
            <h2>Rewrite</h2>
            <p className="sub">Writes a fresh analysis from the selected run. Actions you have started, finished or dismissed are kept; untouched ones are replaced.</p>
            <WriteButton label="Rewrite from this run" />
          </section>}
        </>
      )}
    </main>
  );
}
