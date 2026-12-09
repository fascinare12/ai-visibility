import { notFound } from "next/navigation";
import { listBrands, loadContext, loadOverview } from "../../lib/data.js";
import { loadAssessments } from "../../src/assess.js";
import { Header, Filters, Empty, Rate, pct } from "../ui.js";

export const dynamic = "force-dynamic";

export default async function Overview({ params, searchParams }) {
  const { brand: slug } = await params;
  const sp = await searchParams;
  const [ctx, brands] = await Promise.all([loadContext(slug, sp), listBrands()]);
  if (!ctx) notFound();
  if (!ctx.run) return <Empty ctx={ctx} brands={brands} />;

  const [{ summary: s, comparison, engine }, assessed] = await Promise.all([loadOverview(ctx, sp.engine), loadAssessments(ctx.run.id)]);
  const judged = assessed.rows.filter((r) => !engine || r.engine === engine);
  const positive = judged.filter((r) => r.sentiment === "positive").length;
  const negative = judged.filter((r) => r.sentiment === "negative").length;
  const c = s.counts;
  const self = s.self;

  return (
    <main>
      <Header ctx={ctx} tab="overview" brands={brands} />
      <Filters ctx={ctx} engine={engine} />

      {comparison.flags.length ? (
        <div className="callout">
          <h2>⚠ Engines disagree</h2>
          <p className="sub">Read each engine on its own. The blended figures hide these gaps.</p>
          <ul>{comparison.flags.map((f) => <li key={f.metric}>{f.text}</li>)}</ul>
        </div>
      ) : null}

      <p className="sub">
        Showing {engine ?? "all engines"} · {c.ok} completed answers ({c.neutral} neutral, {c.branded} brand-named)
        {c.errors ? ` · ${c.errors} failed` : ""}{c.noAnswer ? ` · ${c.noAnswer} with no AI answer shown` : ""} · run cost ${s.cost.toFixed(2)}
      </p>

      <div className="tiles">
        <div className="tile">
          <div className="label">Discovery</div>
          <div className="value">{pct(c.neutral ? self.mentionedNeutral / c.neutral : null)}</div>
          <div className="detail">Named in {self.mentionedNeutral} of {c.neutral} answers to neutral questions</div>
        </div>
        <div className="tile">
          <div className="label">Recognition</div>
          <div className="value">{pct(c.branded ? self.mentionedBranded / c.branded : null)}</div>
          <div className="detail">Named in {self.mentionedBranded} of {c.branded} answers when asked about by name</div>
        </div>
        <div className="tile">
          <div className="label">Cited as a source</div>
          <div className="value">{pct(c.ok ? self.cited / c.ok : null)}</div>
          <div className="detail">{self.cited} of {c.ok} answers; read but not cited in {self.considered - self.cited}</div>
        </div>
        <div className="tile">
          <div className="label">Rank by mentions</div>
          <div className="value">{c.ok ? `#${self.rank}` : "n/a"}</div>
          <div className="detail">of {self.of} tracked brands</div>
        </div>
        <div className="tile">
          <div className="label">AI perception</div>
          <div className="value">{judged.length ? pct(positive / judged.length) : "n/a"}</div>
          <div className="detail">
            {judged.length
              ? `positive in ${positive} of ${judged.length} answers naming the brand; ${negative} negative`
              : "Not assessed yet for this run"}
          </div>
        </div>
      </div>

      <section className="card">
        <h2>By engine</h2>
        <p className="sub">The same prompts, asked of each engine.</p>
        <table>
          <thead>
            <tr>
              <th>Engine</th><th>Model</th><th className="num">Answers</th><th>Discovery</th><th>Recognition</th>
              <th>Cited</th><th className="num">Rank</th><th>Most-mentioned competitor</th>
            </tr>
          </thead>
          <tbody>
            {comparison.rows.map((r) => (
              <tr key={r.engine}>
                <td><a href={`?report=${ctx.report.slug}&run=${ctx.run.id}&engine=${r.engine}`}>{r.engine}</a></td>
                <td className="muted">{r.models.join(", ") || "–"}</td>
                <td className="num">{r.answers}{r.noAnswer ? ` (+${r.noAnswer} none)` : ""}</td>
                <td><Rate value={r.discovery} n={r.discoveryN} d={r.neutral} /></td>
                <td><Rate value={r.recognition} /></td>
                <td><Rate value={r.cited} n={r.citedN} d={r.answers} /></td>
                <td className="num">{r.rank ? `#${r.rank}` : "–"}</td>
                <td>{r.leader ?? "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card">
        <h2>Brand positioning</h2>
        <p className="sub">
          Tracked brands by number of answers that name them ({engine ?? "all engines"}). Cited and read count answers that used the brand's own website.
        </p>
        <table>
          <thead>
            <tr><th className="num">Rank</th><th>Brand</th><th>Mentioned</th><th className="num">Cited</th><th className="num">Read</th></tr>
          </thead>
          <tbody>
            {s.ranking.map((r, i) => (
              <tr key={r.name} className={r.isSelf ? "self" : ""}>
                <td className="num">{i + 1}</td>
                <td>{r.name}</td>
                <td><Rate n={r.mentioned} d={c.ok} /></td>
                <td className="num">{r.hasDomain ? r.cited : "–"}</td>
                <td className="num">{r.hasDomain ? r.considered : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {s.ranking.some((r) => !r.hasDomain) ? (
          <p className="muted" style={{ margin: "10px 0 0" }}>– means no website is on file for that brand, so its citations cannot be counted yet.</p>
        ) : null}
      </section>
    </main>
  );
}
