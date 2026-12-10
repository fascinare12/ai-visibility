import { notFound } from "next/navigation";
import { listBrands, loadContext } from "../../../lib/data.js";
import { loadAssessments } from "../../../src/assess.js";
import { loadChecks } from "../../../src/factcheck.js";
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

  const [{ rows, awaiting }, checks] = await Promise.all([loadAssessments(ctx.run.id), loadChecks(ctx.brand.id)]);
  const profile = ctx.brand.profile ?? {};
  const siteFacts = new Map((profile.website_facts ?? []).map((f) => [f.fact, f.url]));
  const siteConflicts = profile.website_conflicts ?? [];
  const path = (u) => { try { return new URL(u).pathname; } catch { return u; } };
  const facts = ctx.brand.profile?.facts ?? [];
  const engines = ctx.run.engines;
  const count = (e, s) => rows.filter((r) => r.engine === e && r.sentiment === s).length;
  const all = rows.flatMap((r) => (r.claims ?? []).map((c) => ({ ...c, engine: r.engine, prompt: r.prompt })));
  // The same claim often comes back from several answers; show it once with its engines.
  const merged = new Map();
  const onFile = new Set(facts.map((f) => f.toLowerCase()));
  for (const c of all) {
    const key = `${c.verdict}|${c.claim.toLowerCase()}`;
    const m = merged.get(key) ?? { ...c, engines: new Set(), times: 0 };
    m.engines.add(c.engine);
    m.times++;
    merged.set(key, m);
  }
  const claims = [...merged.values()];
  const back = `?report=${ctx.report.slug}&run=${ctx.run.id}`;

  return (
    <main>
      <Header ctx={ctx} tab="accuracy" brands={brands} />
      <Filters ctx={ctx} showEngine={false} />

      {sp.added != null ? (
        <p className="ok-note">
          {sp.added} statement{sp.added === "1" ? "" : "s"} added to verified facts. The verdicts below were made before that; re-running the claims check (a paid step) updates them.
        </p>
      ) : null}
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

      {checks.size ? (() => {
        // One row per distinct claim, with what the website says about it.
        const byClaim = new Map();
        for (const c of all) {
          const k = c.claim.trim().toLowerCase();
          const m = byClaim.get(k) ?? { claim: c.claim, engines: new Set(), times: 0, check: checks.get(k) };
          m.engines.add(c.engine);
          m.times++;
          byClaim.set(k, m);
        }
        const list = [...byClaim.values()].sort((x, y) => y.times - x.times);
        const of = (v) => list.filter((c) => (c.check?.verdict ?? "unchecked") === v);
        const who = (c) => <td className="muted" style={{ whiteSpace: "nowrap" }}>{[...c.engines].join(", ")}{c.times > 1 ? ` · ×${c.times}` : ""}</td>;
        const conflicts = of("conflicts"), missing = of("not_found"), matches = of("matches"), unchecked = of("unchecked");
        return (
          <>
            <section className="card">
              <h2>What needs your eye</h2>
              <p className="sub">
                {list.length} distinct claims were checked against {ctx.brand.website} on {(profile.website_checked_at ?? "").slice(0, 10)}.
                {" "}{matches.length} match the website and need nothing from you. The rest are below.
                Matching the website is not proof a claim is true; it means the engine repeated what the site says.
              </p>
              <div className="tiles" style={{ marginBottom: 0 }}>
                <div className="tile"><div className="label">Website disagrees with itself</div><div className="value">{siteConflicts.length}</div><div className="detail">topics to settle first</div></div>
                <div className="tile"><div className="label">Conflict with the website</div><div className="value">{conflicts.length}</div><div className="detail">an engine said something different</div></div>
                <div className="tile"><div className="label">Not on the website</div><div className="value">{missing.length}</div><div className="detail">only you can say if these are true</div></div>
                <div className="tile"><div className="label">Match the website</div><div className="value">{matches.length}</div><div className="detail">no action needed</div></div>
              </div>
            </section>

            {siteConflicts.length ? (
              <section className="card">
                <h2>Your website disagrees with itself ({siteConflicts.length})</h2>
                <p className="sub">Different pages give different answers. Engines repeat whichever page they read, so these are the likeliest source of wrong answers. Decide which is right and correct the other pages.</p>
                {siteConflicts.map((c, i) => (
                  <div key={i} className="finding">
                    <strong>{c.topic}</strong>
                    <ul>
                      {c.statements.map((st, j) => <li key={j}>{st.says} <a href={st.url} target="_blank" rel="noreferrer" className="muted">{path(st.url)}</a></li>)}
                    </ul>
                  </div>
                ))}
              </section>
            ) : null}

            {conflicts.length ? (
              <section className="card">
                <h2>Claims that conflict with your website ({conflicts.length})</h2>
                <p className="sub">An engine stated one thing and the website says another. Either the engine is wrong, or the website is out of date.</p>
                <table>
                  <thead><tr><th>The engine said</th><th>The website says</th><th>Engines</th></tr></thead>
                  <tbody>
                    {conflicts.map((c, i) => (
                      <tr key={i}>
                        <td>{c.claim}</td>
                        <td>
                          {c.check.note ? <div>{c.check.note}</div> : null}
                          {c.check.quote ? <div className="muted">“{c.check.quote}” <a href={c.check.url} target="_blank" rel="noreferrer">{path(c.check.url)}</a></div> : null}
                        </td>
                        {who(c)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            ) : null}

            {missing.length + unchecked.length ? (
              <section className="card">
                <h2>Claims not found on your website ({missing.length + unchecked.length})</h2>
                <p className="sub">The engines got these from somewhere else, such as directories or business-data sites.{ctx.viewer ? "" : " Tick the ones you know are true to add them to verified facts; leave the rest."}</p>
                <form method="post" action={`/api/brands/${ctx.brand.slug}/facts`}>
                  <input type="hidden" name="back" value={back} />
                  <table>
                    <tbody>
                      {[...missing, ...unchecked].map((c, i) => (
                        <tr key={i}>
                          {ctx.viewer ? null : <td style={{ width: 28 }}>{onFile.has(c.claim.toLowerCase()) ? "✓" : <input type="checkbox" name="fact" value={c.claim} title="This is true" />}</td>}
                          <td>{c.claim}{c.check?.note ? <span className="muted"> · {c.check.note}</span> : null}{c.check ? null : <span className="muted"> · not checked against the website yet</span>}</td>
                          {who(c)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {ctx.viewer ? null : <div style={{ marginTop: 10 }}><button type="submit">Add ticked claims to verified facts</button></div>}
                </form>
              </section>
            ) : null}

            <section className="card">
              <details>
                <summary>{matches.length} claims that match your website</summary>
                <table>
                  <tbody>
                    {matches.map((c, i) => (
                      <tr key={i}>
                        <td>{c.claim}<div className="muted">“{c.check.quote}” <a href={c.check.url} target="_blank" rel="noreferrer">{path(c.check.url)}</a></div></td>
                        {who(c)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            </section>
          </>
        );
      })() : (
      <section className="card">
        <h2>What the engines claim about {ctx.brand.name}</h2>
        <p className="sub">
          {all.length} claims ({claims.length} distinct) checked against {facts.length} verified fact{facts.length === 1 ? "" : "s"} on file.
          {facts.length ? "" : " The facts sheet is empty, so every claim shows as not on the sheet. Review the list and tell me which are true."}
        </p>
        {VERDICTS.map(([key, label, help]) => {
          const list = claims.filter((c) => c.verdict === key).sort((a, b) => b.times - a.times);
          if (!list.length) return null;
          const tickable = key === "unverified";
          const table = (
            <table>
              <tbody>
                {list.map((c, i) => (
                  <tr key={i}>
                    {tickable ? (
                      <td style={{ width: 28 }}>
                        {onFile.has(c.claim.toLowerCase()) ? "✓" : <input type="checkbox" name="fact" value={c.claim} title="This is true" />}
                      </td>
                    ) : null}
                    <td>{c.claim}{c.fact ? <span className="muted"> · {c.fact}</span> : null}</td>
                    <td className="muted" style={{ whiteSpace: "nowrap" }} title={c.prompt}>
                      {[...c.engines].join(", ")}{c.times > 1 ? ` · ×${c.times}` : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          );
          return (
            <div key={key} style={{ marginTop: 14 }}>
              <strong>{label} ({list.length})</strong>
              <div className="muted">{help}</div>
              {tickable ? (
                <form method="post" action={`/api/brands/${ctx.brand.slug}/facts`}>
                  <input type="hidden" name="back" value={back} />
                  {table}
                  <div style={{ marginTop: 10 }}>
                    <button type="submit">Add ticked claims to verified facts</button>
                    <span className="muted" style={{ marginLeft: 10 }}>Tick only what you know is true. Wording can be edited afterwards under Settings.</span>
                  </div>
                </form>
              ) : table}
            </div>
          );
        })}
      </section>
      )}

      <section className="card">
        <h2>Verified facts on file</h2>
        <p className="sub">
          {facts.length} facts: {siteFacts.size} taken from the website, {facts.length - [...siteFacts.keys()].filter((f) => facts.includes(f)).length} confirmed by hand. Edit them under Settings.
        </p>
        {facts.length ? (
          <ol>
            {facts.map((f, i) => (
              <li key={i}>{f} {siteFacts.has(f) ? <a href={siteFacts.get(f)} target="_blank" rel="noreferrer" className="muted">{path(siteFacts.get(f))}</a> : <span className="muted">· confirmed by hand</span>}</li>
            ))}
          </ol>
        ) : <p className="muted">None yet.</p>}
      </section>
    </main>
  );
}
