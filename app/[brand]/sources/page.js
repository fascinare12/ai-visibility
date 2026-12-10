import { notFound } from "next/navigation";
import { listBrands, loadContext } from "../../../lib/data.js";
import { query } from "../../../src/db.js";
import { ownsDomain } from "../../../src/analyze.js";
import { Header, Filters, Empty } from "../../ui.js";

export const dynamic = "force-dynamic";

export default async function Sources({ params, searchParams }) {
  const { brand: slug } = await params;
  const sp = await searchParams;
  const [ctx, brands] = await Promise.all([loadContext(slug, sp), listBrands()]);
  if (!ctx) notFound();
  if (!ctx.run) return <Empty ctx={ctx} brands={brands} />;

  const engine = ctx.run.engines.includes(sp.engine) ? sp.engine : undefined;
  const args = engine ? [ctx.run.id, engine] : [ctx.run.id];
  const and = engine ? "AND a.engine = $2" : "";
  const [rows, named] = await Promise.all([
    query(
      `SELECT s.domain, a.engine, s.answer_id, bool_or(s.cited) AS cited
       FROM answer_sources s JOIN answers a ON a.id = s.answer_id
       WHERE a.run_id = $1 AND a.status = 'ok' ${and}
       GROUP BY s.domain, a.engine, s.answer_id`,
      args,
    ),
    query(
      `SELECT m.answer_id, bool_or(e.is_self) AS self, bool_or(NOT e.is_self) AS other
       FROM answer_mentions m JOIN entities e ON e.id = m.entity_id JOIN answers a ON a.id = m.answer_id
       WHERE a.run_id = $1 ${and} GROUP BY m.answer_id`,
      args,
    ),
  ]);
  const flags = new Map(named.map((n) => [n.answer_id, n]));

  // Boosting: cited in an answer that names the brand.
  // Against: cited in an answer that names a competitor and leaves the brand out.
  const domains = new Map();
  for (const r of rows) {
    const d = domains.get(r.domain) ?? { domain: r.domain, read: 0, cited: 0, boost: 0, against: 0, engines: new Set() };
    d.read++;
    d.engines.add(r.engine);
    if (r.cited) {
      d.cited++;
      const f = flags.get(r.answer_id);
      if (f?.self) d.boost++;
      else if (f?.other) d.against++;
    }
    domains.set(r.domain, d);
  }
  const owner = (domain) => ctx.entities.find((e) => ownsDomain(e, domain));
  // Whose website it is: yours, a competitor on your list, or neither.
  const TYPES = { self: "Your website", competitor: "Competitor website", independent: "Independent website" };
  for (const d of domains.values()) {
    d.owner = owner(d.domain);
    d.type = d.owner ? (d.owner.is_self ? "self" : "competitor") : "independent";
  }
  const type = TYPES[sp.type] ? sp.type : "";
  const everything = [...domains.values()];
  const byType = Object.keys(TYPES).map((k) => {
    const list = everything.filter((d) => d.type === k);
    const sum = (f) => list.reduce((n, d) => n + d[f], 0);
    return { key: k, sites: list.length, cited: sum("cited"), boost: sum("boost"), against: sum("against"), read: sum("read") };
  });
  const citedTotal = byType.reduce((n, t) => n + t.cited, 0);
  const all = type ? everything.filter((d) => d.type === type) : everything;
  const boosting = all.filter((d) => d.boost > 0 && d.boost >= d.against).sort((a, b) => b.boost - a.boost || b.read - a.read);
  const against = all.filter((d) => d.against > d.boost).sort((a, b) => b.against - a.against || b.read - a.read);
  const selfName = ctx.entities.find((e) => e.is_self).name;

  const Table = ({ list }) => (
    <table>
      <thead>
        <tr><th>Website</th><th>Type</th><th className="num">Cited with {selfName}</th><th className="num">Cited without</th><th className="num">Read in</th><th>Engines</th></tr>
      </thead>
      <tbody>
        {list.slice(0, 40).map((d) => {
          const o = d.owner;
          return (
            <tr key={d.domain} className={o?.is_self ? "self" : ""}>
              <td>{d.domain}</td>
              <td className={o ? "" : "muted"}>{o?.is_self ? "Yours" : o ? `Competitor · ${o.name}` : "Independent"}</td>
              <td className="num">{d.boost}</td>
              <td className="num">{d.against}</td>
              <td className="num">{d.read}</td>
              <td className="muted">{[...d.engines].join(", ")}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );

  return (
    <main>
      <Header ctx={ctx} tab="sources" brands={brands} />
      <Filters ctx={ctx} engine={engine}>
        <label>Website type
          <select name="type" defaultValue={type}>
            <option value="">All types</option>
            {Object.entries(TYPES).map(([k, label]) => <option key={k} value={k}>{label}s</option>)}
          </select>
        </label>
      </Filters>

      <div className="tiles">
        <div className="tile"><div className="label">Sources boosting you</div><div className="value">{boosting.length}</div><div className="detail">Cited in answers that name {selfName}</div></div>
        <div className="tile"><div className="label">Sources working against you</div><div className="value">{against.length}</div><div className="detail">Cited in answers that name a competitor and leave you out</div></div>
        <div className="tile"><div className="label">Sources considered</div><div className="value">{all.length}</div><div className="detail">Websites read across this run ({engine ?? "all engines"})</div></div>
      </div>

      <section className="card">
        <h2>Whose websites the engines cite</h2>
        <p className="sub">
          Every website read in this run ({engine ?? "all engines"}), split by who owns it. Competitor means a company on your competitor list;
          independent is everything else: directories, trade publications, reference sites, and companies you do not track.
        </p>
        <table>
          <thead>
            <tr><th>Type</th><th className="num">Websites</th><th className="num">Citations</th><th className="num">Share of citations</th><th className="num">Cited with {selfName}</th><th className="num">Cited without</th><th className="num">Read in</th></tr>
          </thead>
          <tbody>
            {byType.map((t) => (
              <tr key={t.key} className={t.key === "self" ? "self" : ""}>
                <td><a href={`?report=${ctx.report.slug}&run=${ctx.run.id}${engine ? `&engine=${engine}` : ""}&type=${t.key}`}>{TYPES[t.key]}s</a></td>
                <td className="num">{t.sites}</td>
                <td className="num">{t.cited}</td>
                <td className="num">{citedTotal ? `${Math.round((t.cited / citedTotal) * 100)}%` : "–"}</td>
                <td className="num">{t.boost}</td>
                <td className="num">{t.against}</td>
                <td className="num">{t.read}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card">
        <h2>Sources boosting you</h2>
        <p className="sub">Websites the engines cited in answers that named {selfName}.</p>
        {boosting.length ? <Table list={boosting} /> : <p className="muted">None in this view.</p>}
      </section>

      <section className="card">
        <h2>Sources working against you</h2>
        <p className="sub">Websites cited in answers that recommended a competitor without naming {selfName}. Top {Math.min(40, against.length)} of {against.length}.</p>
        {against.length ? <Table list={against} /> : <p className="muted">None in this view.</p>}
      </section>
    </main>
  );
}
