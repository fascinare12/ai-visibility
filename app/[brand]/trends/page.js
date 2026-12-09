import { notFound } from "next/navigation";
import { listBrands, loadContext } from "../../../lib/data.js";
import { trends, stability } from "../../../src/report.js";
import { Header, Empty, pct } from "../../ui.js";

export const dynamic = "force-dynamic";

// Colour follows the engine, never its position in a list.
const SERIES = { claude: 1, chatgpt: 2, gemini: 3, perplexity: 4, "google-aio": 5 };
const colorOf = (engine) => `var(--series-${SERIES[engine] ?? 1})`;
const day = (d) => new Date(d).toISOString().slice(0, 10);

function Chart({ title, runs, points, field, countField, totalField }) {
  const W = 520, H = 220, L = 40, R = 16, T = 12, B = 34;
  const x = (i) => (runs.length === 1 ? L + (W - L - R) / 2 : L + (i * (W - L - R)) / (runs.length - 1));
  const y = (v) => T + (1 - v) * (H - T - B);
  const engines = [...new Set(points.map((p) => p.engine))];
  const labelEvery = Math.ceil(runs.length / 6);
  return (
    <figure className="chart">
      <figcaption>{title}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title} by engine across runs`}>
        {[0, 0.25, 0.5, 0.75, 1].map((g) => (
          <g key={g}>
            <line x1={L} x2={W - R} y1={y(g)} y2={y(g)} className="grid" />
            <text x={L - 6} y={y(g) + 4} textAnchor="end" className="axis">{Math.round(g * 100)}%</text>
          </g>
        ))}
        {runs.map((r, i) => (i % labelEvery === 0 ? (
          <text key={r.id} x={x(i)} y={H - 12} textAnchor="middle" className="axis">#{r.id} · {day(r.started_at).slice(5)}</text>
        ) : null))}
        {engines.map((e) => {
          const pts = points.filter((p) => p.engine === e && p[field] != null).map((p) => ({ ...p, i: runs.findIndex((r) => r.id === p.runId) }));
          return (
            <g key={e}>
              {pts.length > 1 ? (
                <polyline fill="none" stroke={colorOf(e)} strokeWidth="2" strokeLinejoin="round" points={pts.map((p) => `${x(p.i)},${y(p[field])}`).join(" ")} />
              ) : null}
              {pts.map((p) => (
                <g key={p.runId}>
                  <circle cx={x(p.i)} cy={y(p[field])} r="5" fill={colorOf(e)} className="dot" />
                  <circle cx={x(p.i)} cy={y(p[field])} r="12" fill="transparent">
                    <title>{`${e} · run #${p.runId} (${day(p.date)}) · ${pct(p[field])} (${p[countField]} of ${p[totalField]})`}</title>
                  </circle>
                </g>
              ))}
            </g>
          );
        })}
      </svg>
      <div className="legend">
        {engines.map((e) => <span key={e}><i style={{ background: colorOf(e) }} />{e}</span>)}
      </div>
    </figure>
  );
}

const VERDICT = {
  always: "Always named",
  never: "Never named — stable gap",
  varies: "Varies between readings",
  single: "One reading only",
};

export default async function Trends({ params, searchParams }) {
  const { brand: slug } = await params;
  const sp = await searchParams;
  const [ctx, brands] = await Promise.all([loadContext(slug, sp), listBrands()]);
  if (!ctx) notFound();
  if (!ctx.run) return <Empty ctx={ctx} brands={brands} />;

  const self = ctx.entities.find((e) => e.is_self);
  const [{ runs, points }, stable] = await Promise.all([
    trends({ reportId: ctx.report.id, entities: ctx.entities }),
    stability({ reportId: ctx.report.id, selfId: self.id }),
  ]);
  const shown = runs.filter((r) => points.some((p) => p.runId === r.id));
  const engines = [...new Set(stable.map((s) => s.engine))];
  const prompts = [...new Map(stable.map((s) => [s.prompt_id, s])).values()];
  const maxReadings = Math.max(0, ...stable.map((s) => s.readings));
  const modelChanges = [...new Set(points.map((p) => p.engine))].filter((e) => new Set(points.filter((p) => p.engine === e).map((p) => p.models.join(","))).size > 1);

  return (
    <main>
      <Header ctx={ctx} tab="trends" brands={brands} />

      <section className="card">
        <h2>Trend by engine</h2>
        <p className="sub">
          Every run is scored on the same fixed pulse prompts, so a pulse run and a full run are comparable.
          {shown.length < 2 ? " There is one run so far; lines appear from the second run on." : ""}
        </p>
        <div className="charts">
          <Chart title="Discovery (named on neutral prompts)" runs={shown} points={points} field="discovery" countField="discoveryN" totalField="neutral" />
          <Chart title="Cited as a source" runs={shown} points={points} field="cited" countField="citedN" totalField="answers" />
        </div>
        {modelChanges.length ? (
          <p className="warn">The model behind {modelChanges.join(", ")} changed between runs. A shift at that point may come from the model, not from your content.</p>
        ) : null}
        <table>
          <thead>
            <tr><th>Run</th><th>Date</th><th>Size</th><th>Engine</th><th>Model</th><th className="num">Discovery</th><th className="num">Cited</th><th className="num">Rank</th></tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={`${p.runId}-${p.engine}`}>
                <td>#{p.runId}{p.note ? ` · ${p.note}` : ""}</td>
                <td>{day(p.date)}</td>
                <td>{p.size}</td>
                <td>{p.engine}</td>
                <td className="muted">{p.models.join(", ")}</td>
                <td className="num">{pct(p.discovery)} ({p.discoveryN}/{p.neutral})</td>
                <td className="num">{pct(p.cited)} ({p.citedN}/{p.answers})</td>
                <td className="num">#{p.rank} of {p.of}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card">
        <h2>Prompt stability</h2>
        <p className="sub">
          How often each pulse prompt named {self.name}, counting every repeat and run. A single miss is noise; a prompt that never names the brand over several readings is a stable gap.
          {maxReadings < 2 ? " Each prompt has one reading so far, so nothing can be called stable yet. Run again, or use repeats, to fill this in." : ""}
        </p>
        <table>
          <thead>
            <tr><th>Prompt</th>{engines.map((e) => <th key={e}>{e}</th>)}</tr>
          </thead>
          <tbody>
            {prompts.map((p) => (
              <tr key={p.prompt_id}>
                <td>{p.text} <span className="muted">· {p.topic}</span></td>
                {engines.map((e) => {
                  const s = stable.find((r) => r.prompt_id === p.prompt_id && r.engine === e);
                  return <td key={e} style={{ whiteSpace: "nowrap" }}>{s ? <>{s.named}/{s.readings} <span className="muted">· {VERDICT[s.verdict]}</span></> : "–"}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </main>
  );
}
