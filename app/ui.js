// Small shared pieces for the dashboard pages (server components).
import BrandSwitcher from "./brand-switcher.js";

export const pct = (v) => (v == null ? "n/a" : `${Math.round(v * 100)}%`);
export const ratio = (n, d) => (d ? n / d : null);

export function Rate({ value, n, d }) {
  const v = value ?? ratio(n, d);
  const title = d != null ? `${n} of ${d}` : undefined;
  return (
    <div className="rate" title={title}>
      <span className="pct">{pct(v)}</span>
      <span className="track">
        <i style={{ width: `${Math.round((v ?? 0) * 100)}%` }} />
      </span>
    </div>
  );
}

// Single-hue cell: darker means a larger share. The number is always shown.
export function Heat({ n, d }) {
  if (!d) return <td className="heat muted">–</td>;
  const v = n / d;
  return (
    <td className="heat" style={{ background: `rgba(var(--heat-rgb), ${(0.08 + v * 0.5).toFixed(2)})` }} title={`${n} of ${d} answers`}>
      {n}/{d}
    </td>
  );
}

export function Header({ ctx, tab, brands }) {
  const { brand, report, run, viewer } = ctx;
  const q = run ? `?report=${report.slug}&run=${run.id}` : "";
  return (
    <>
      <header className="top">
        <div>
          <h1>{brand.name}</h1>
          <p className="sub">
            {report ? `${report.name} · ${report.country}/${report.language}` : "No report plan yet"}
          </p>
        </div>
        {viewer ? <span className="pill">View only</span> : <BrandSwitcher brands={brands} current={brand.slug} />}
      </header>
      <nav className="tabs">
        <a href={`/${brand.slug}${q}`} className={tab === "overview" ? "on" : ""}>Brand perception</a>
        <a href={`/${brand.slug}/topics${q}`} className={tab === "topics" ? "on" : ""}>Topics &amp; prompts</a>
        <a href={`/${brand.slug}/sources${q}`} className={tab === "sources" ? "on" : ""}>Sources</a>
        <a href={`/${brand.slug}/accuracy${q}`} className={tab === "accuracy" ? "on" : ""}>Accuracy</a>
        <a href={`/${brand.slug}/trends${q}`} className={tab === "trends" ? "on" : ""}>Trends</a>
        <a href={`/${brand.slug}/strategy${q}`} className={tab === "strategy" ? "on" : ""}>Strategy</a>
        {viewer ? null : (
          <a href={`/${brand.slug}/business${q}`} className={tab === "business" ? "on" : ""}>Business</a>
        )}
        <a href={`/${brand.slug}/actions${report ? `?report=${report.slug}` : ""}`} className={tab === "actions" ? "on" : ""}>Actions</a>
        {viewer ? null : (
          <a href={`/${brand.slug}/settings${report ? `?report=${report.slug}` : ""}`} className={tab === "settings" ? "on" : ""}>Settings</a>
        )}
      </nav>
    </>
  );
}

export function Filters({ ctx, engine, showEngine = true, children }) {
  const { reports, report, runs, run } = ctx;
  return (
    <form className="filters" method="get">
      {reports.length > 1 ? (
        <label>
          Report
          <select name="report" defaultValue={report.slug}>
            {reports.map((r) => <option key={r.slug} value={r.slug}>{r.name}</option>)}
          </select>
        </label>
      ) : (
        <input type="hidden" name="report" value={report.slug} />
      )}
      <label>
        Run
        <select name="run" defaultValue={run.id}>
          {runs.map((r) => (
            <option key={r.id} value={r.id}>
              #{r.id} · {new Date(r.started_at).toISOString().slice(0, 10)} · {r.size} · {r.ok} answers{r.note ? ` · ${r.note}` : ""}
            </option>
          ))}
        </select>
      </label>
      {showEngine ? (
        <label>
          Engine
          <select name="engine" defaultValue={engine ?? ""}>
            <option value="">All engines</option>
            {run.engines.map((e) => <option key={e} value={e}>{e}</option>)}
          </select>
        </label>
      ) : null}
      {children}
      <button type="submit">Show</button>
    </form>
  );
}

export function Empty({ ctx, brands }) {
  return (
    <main>
      <Header ctx={ctx} tab="" brands={brands} />
      <section className="card">
        <h2>No runs yet</h2>
        <p className="sub">Run an audit from the command line and it will appear here.</p>
      </section>
    </main>
  );
}
