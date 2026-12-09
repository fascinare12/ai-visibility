import { notFound } from "next/navigation";
import { listBrands, loadContext } from "../../../lib/data.js";
import { loadAssessments } from "../../../src/assess.js";
import { Header, Filters, Empty } from "../../ui.js";

export const dynamic = "force-dynamic";

const VERDICTS = [
  ["contradicted", "✗ Contradicts a verified fact", "These are wrong according to your facts sheet. Fix the source the engine is reading."],
  ["unverified", "? Not on your facts sheet", "The engine stated these; nothing on file confirms or denies them. Confirm the true ones as facts and flag the false ones."],
  ["supported", "✓ Matches a verified fact", "The engine got these right."],
];

export default async function Accuracy({ params, searchParams }) {
  const { brand: slug } = await params;
  const sp = await searchParams;
  const [ctx, brands] = await Promise.all([loadContext(slug, sp), listBrands()]);
  if (!ctx) notFound();
  if (!ctx.run) return <Empty ctx={ctx} brands={brands} />;

  const { rows, awaiting } = await loadAssessments(ctx.run.id);
  const facts = ctx.brand.profile?.facts ?? [];
  const engines = ctx.run.engines;
  const count = (e, s) => rows.filter((r) => r.engine === e && r.sentiment === s).length;
  const claims = rows.flatMap((r) => (r.claims ?? []).map((c) => ({ ...c, engine: r.engine, prompt: r.prompt })));

  return (
    <main>
      <Header ctx={ctx} tab="accuracy" brands={brands} />
      <Filters ctx={ctx} showEngine={false} />

      {awaiting ? (
        <p className="warn" style={{ marginBottom: 16 }}>
          {awaiting} answer{awaiting === 1 ? "" : "s"} in this run name{awaiting === 1 ? "s" : ""} the brand but {awaiting === 1 ? "has" : "have"} not been assessed yet. Assessment is a separate, paid step run from the command line.
        </p>
      ) : null}

      <section className="card">
        <h2>AI perception</h2>
        <p className="sub">How {ctx.brand.name} is portrayed in the answers that name it.</p>
        {rows.length ? (
          <table>
            <thead><tr><th>Engine</th><th className="num">Answers naming the brand</th><th className="num">Positive</th><th className="num">Neutral</th><th className="num">Negative</th></tr></thead>
            <tbody>
              {engines.map((e) => {
                const n = rows.filter((r) => r.engine === e).length;
                return (
                  <tr key={e}>
                    <td>{e}</td><td className="num">{n}</td>
                    <td className="num">{count(e, "positive")}</td><td className="num">{count(e, "neutral")}</td><td className="num">{count(e, "negative")}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : <p className="muted">No assessments yet for this run.</p>}
        {rows.filter((r) => r.sentiment === "negative").map((r) => (
          <p key={r.answer_id} className="warn" style={{ marginTop: 10 }}>Negative on {r.engine}: {r.sentiment_reason} <span className="muted">· "{r.prompt}"</span></p>
        ))}
      </section>

      <section className="card">
        <h2>What the engines claim about {ctx.brand.name}</h2>
        <p className="sub">
          {claims.length} claims checked against {facts.length} verified fact{facts.length === 1 ? "" : "s"} on file.
          {facts.length ? "" : " The facts sheet is empty, so every claim shows as not on the sheet. Review the list and tell me which are true."}
        </p>
        {VERDICTS.map(([key, label, help]) => {
          const list = claims.filter((c) => c.verdict === key);
          if (!list.length) return null;
          return (
            <div key={key} style={{ marginTop: 14 }}>
              <strong>{label} ({list.length})</strong>
              <div className="muted">{help}</div>
              <table>
                <tbody>
                  {list.map((c, i) => (
                    <tr key={i}>
                      <td>{c.claim}{c.fact ? <span className="muted"> · {c.fact}</span> : null}</td>
                      <td className="muted" style={{ whiteSpace: "nowrap" }} title={c.prompt}>{c.engine}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        })}
      </section>

      <section className="card">
        <h2>Verified facts on file</h2>
        {facts.length ? <ol>{facts.map((f, i) => <li key={i}>{f}</li>)}</ol> : <p className="muted">None yet.</p>}
      </section>
    </main>
  );
}
