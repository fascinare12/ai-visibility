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
  const rows = await query(
    `SELECT s.domain, a.engine, s.answer_id, bool_or(s.cited) AS cited
     FROM answer_sources s JOIN answers a ON a.id = s.answer_id
     WHERE a.run_id = $1 AND a.status = 'ok' ${engine ? "AND a.engine = $2" : ""}
     GROUP BY s.domain, a.engine, s.answer_id`,
    engine ? [ctx.run.id, engine] : [ctx.run.id],
  );

  const domains = new Map();
  for (const r of rows) {
    const d = domains.get(r.domain) ?? { domain: r.domain, read: 0, cited: 0, engines: new Set() };
    d.read++;
    if (r.cited) d.cited++;
    d.engines.add(r.engine);
    domains.set(r.domain, d);
  }
  const owner = (domain) => ctx.entities.find((e) => ownsDomain(e, domain));
  const list = [...domains.values()].sort((a, b) => b.cited - a.cited || b.read - a.read);
  const top = list.slice(0, 60);

  return (
    <main>
      <Header ctx={ctx} tab="sources" brands={brands} />
      <Filters ctx={ctx} engine={engine} />
      <section className="card">
        <h2>Sources</h2>
        <p className="sub">
          {list.length} websites were read across this run ({engine ?? "all engines"}); the top {top.length} are shown.
          Cited counts answers that pointed to the site; read counts answers where the engine opened it.
        </p>
        <table>
          <thead>
            <tr><th>Website</th><th>Belongs to</th><th className="num">Cited in</th><th className="num">Read in</th><th>Engines</th></tr>
          </thead>
          <tbody>
            {top.map((d) => {
              const o = owner(d.domain);
              return (
                <tr key={d.domain} className={o?.is_self ? "self" : ""}>
                  <td>{d.domain}</td>
                  <td className={o ? "" : "muted"}>{o ? o.name : "–"}</td>
                  <td className="num">{d.cited}</td>
                  <td className="num">{d.read}</td>
                  <td className="muted">{[...d.engines].join(", ")}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </main>
  );
}
