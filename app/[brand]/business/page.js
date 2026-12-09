import { notFound } from "next/navigation";
import { listBrands, loadContext, loadOverview } from "../../../lib/data.js";
import { loadOutcomes, METRIC_LABELS } from "../../../src/outcomes.js";
import { Header, pct } from "../../ui.js";

export const dynamic = "force-dynamic";

const MONEY = new Set(["spend", "quote_value", "order_value"]);
const fmt = (m, v) =>
  v == null ? "–" : MONEY.has(m) ? `$${Math.round(v).toLocaleString("en-US")}` : Math.round(v).toLocaleString("en-US");

export default async function Business({ params, searchParams }) {
  const { brand: slug } = await params;
  const sp = await searchParams;
  const [ctx, brands] = await Promise.all([loadContext(slug, sp), listBrands()]);
  if (!ctx) notFound();
  const o = await loadOutcomes(ctx.brand.id);
  const comparison = ctx.run ? (await loadOverview(ctx)).comparison : null;

  // Visibility per topic for the selected run: share of answers naming the brand, per engine.
  const topicNames = comparison ? [...new Set(comparison.rows.flatMap((r) => r.topics.map((t) => t.name)))] : [];
  const visibility = (topic) => {
    const cells = comparison.rows.map((r) => ({ engine: r.engine, t: r.topics.find((x) => x.name === topic) })).filter((x) => x.t?.answers);
    if (!cells.length) return null;
    const n = cells.reduce((s, x) => s + x.t.mentioned, 0);
    const d = cells.reduce((s, x) => s + x.t.answers, 0);
    const worst = [...cells].sort((a, b) => a.t.mentioned / a.t.answers - b.t.mentioned / b.t.answers)[0];
    return { n, d, worst: `${worst.engine} ${worst.t.mentioned}/${worst.t.answers}` };
  };
  const outcome = (topic) => o.byTopic.find((t) => t.key === topic);
  const unmapped = outcome("");

  const Cols = () => o.metrics.map((m) => <th key={m} className="num">{METRIC_LABELS[m]}</th>);
  const Vals = ({ r }) => o.metrics.map((m) => <td key={m} className="num">{fmt(m, r?.[m])}</td>);

  return (
    <main>
      <Header ctx={ctx} tab="business" brands={brands} />
      {sp.saved ? <p className="ok-note">{sp.saved}</p> : null}
      {sp.error ? <p className="warn" style={{ marginBottom: 16 }}>{sp.error}</p> : null}

      {!o.has ? (
        <section className="card">
          <h2>No business figures yet</h2>
          <p className="sub">Load monthly totals for paid search, leads, quotes or orders to read them next to visibility. Use the form at the bottom of this page.</p>
        </section>
      ) : (
        <>
          <section className="card">
            <h2>Visibility next to business results, by topic</h2>
            <p className="sub">
              Visibility is from run #{ctx.run?.id ?? "–"}: answers naming {ctx.brand.name} out of answers given, all engines together, with the weakest engine named.
              Business figures are totals for {o.periods.length} month{o.periods.length === 1 ? "" : "s"} ({o.periods.at(-1)} to {o.periods[0]}) for the labels mapped to each topic below.
              A topic that brings in business but is weakly visible is where a gap costs the most. This table shows the two side by side; it does not show that one causes the other.
            </p>
            <table>
              <thead><tr><th>Topic</th><th className="num">Named in answers</th><th>Weakest engine</th><Cols /></tr></thead>
              <tbody>
                {topicNames.map((t) => {
                  const v = visibility(t);
                  return (
                    <tr key={t}>
                      <td>{t}</td>
                      <td className="num">{v ? `${pct(v.n / v.d)} (${v.n}/${v.d})` : "–"}</td>
                      <td className="muted">{v?.worst ?? "–"}</td>
                      <Vals r={outcome(t)} />
                    </tr>
                  );
                })}
                {unmapped ? (
                  <tr><td className="muted">Not mapped to a topic</td><td className="num">–</td><td>–</td><Vals r={unmapped} /></tr>
                ) : null}
              </tbody>
            </table>
          </section>

          <section className="card">
            <h2>By month</h2>
            <p className="sub">All labels together. Sources: {o.sources.join(", ")}. Last loaded {o.importedAt ? new Date(o.importedAt).toISOString().slice(0, 10) : "–"}.</p>
            <table>
              <thead><tr><th>Month</th><Cols /></tr></thead>
              <tbody>{o.byPeriod.map((r) => <tr key={r.key}><td>{r.key}</td><Vals r={r} /></tr>)}</tbody>
            </table>
          </section>

          <form method="post" action={`/api/brands/${slug}/outcomes`}>
            <input type="hidden" name="mode" value="map" />
            <section className="card">
              <h2>Labels and the topic each belongs to</h2>
              <p className="sub">A label is a search term, campaign, lead source or product line from the loaded figures. Pick the topic it belongs to, or leave it unmapped.</p>
              <table>
                <thead><tr><th>Label</th><th>Source</th><th>Topic</th><Cols /></tr></thead>
                <tbody>
                  {o.labels.map((l, i) => (
                    <tr key={l.label}>
                      <td>{l.label}<input type="hidden" name={`label_${i}`} value={l.label} /></td>
                      <td className="muted">{l.sources.join(", ")}</td>
                      <td>
                        <select name={`topic_${i}`} defaultValue={l.topic ?? ""}>
                          <option value="">Not mapped</option>
                          {[...new Set([...topicNames, ...(l.topic ? [l.topic] : [])])].map((t) => <option key={t} value={t}>{t}</option>)}
                        </select>
                      </td>
                      <Vals r={l} />
                    </tr>
                  ))}
                </tbody>
              </table>
              <div style={{ marginTop: 10 }}><button type="submit">Save topic mapping</button></div>
            </section>
          </form>
        </>
      )}

      <section className="card">
        <h2>Load figures from a spreadsheet</h2>
        <p className="sub">
          Paste the contents of a CSV file. It needs a <strong>period</strong> column (like 2026-11) and a <strong>label</strong> column, plus any of:
          topic, spend, clicks, leads, quotes, quote_value, orders, order_value. Loading the same source again replaces its rows for the same month and label.
          Load monthly totals only, never customer names.
        </p>
        <form method="post" action={`/api/brands/${slug}/outcomes`} className="stack">
          <input type="hidden" name="mode" value="import" />
          <label>Where the figures come from<input name="source" required placeholder="google-ads" maxLength={40} /></label>
          <label>CSV contents<textarea name="csv" rows={6} required placeholder={"period,label,spend,clicks\n2026-11,widget suppliers,1250,340"} /></label>
          <div><button type="submit">Load figures</button></div>
        </form>
      </section>
    </main>
  );
}
