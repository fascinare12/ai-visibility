import { notFound } from "next/navigation";
import { listBrands, loadContext } from "../../../lib/data.js";
import { query } from "../../../src/db.js";
import { headers } from "next/headers";
import { Header } from "../../ui.js";
import { engines as ENGINES } from "../../../src/engines/index.js";

export const dynamic = "force-dynamic";

const TIERS = [[1, "Pulse (every run)"], [2, "Standard and full"], [3, "Full only"]];

export default async function Settings({ params, searchParams }) {
  const { brand: slug } = await params;
  const sp = await searchParams;
  const [ctx, brands] = await Promise.all([loadContext(slug, sp), listBrands()]);
  if (!ctx) notFound();
  const { brand, report, entities } = ctx;
  const self = entities.find((e) => e.is_self);
  const competitors = entities.filter((e) => !e.is_self);
  const facts = brand.profile?.facts ?? [];

  const prompts = report
    ? await query(
        `SELECT p.id, p.text, p.kind, p.tier, p.active, t.id AS topic_id, t.name AS topic, t.position,
                (SELECT count(*)::int FROM answers a WHERE a.prompt_id = p.id) AS answers
         FROM prompts p JOIN topics t ON t.id = p.topic_id WHERE t.report_id = $1 ORDER BY t.position, t.id, p.id`,
        [report.id],
      )
    : [];
  const used = await query(
    `SELECT a.engine, count(*) FILTER (WHERE a.status = 'ok')::int AS answers, max(r.id)::int AS run_id,
            max(a.created_at) AS last, (array_agg(a.model ORDER BY a.id DESC))[1] AS model
     FROM answers a JOIN runs r ON r.id = a.run_id JOIN reports rp ON rp.id = r.report_id
     WHERE rp.brand_id = $1 GROUP BY a.engine`,
    [brand.id],
  );
  const engineRows = Object.entries(ENGINES).filter(([id]) => id !== "mock").map(([id, e]) => ({ id, label: e.label, ...(used.find((u) => u.engine === id) ?? {}) }));
  const links = await query(`SELECT id, token, label, created_at, revoked_at FROM share_links WHERE brand_id = $1 ORDER BY id DESC`, [brand.id]);
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "http"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
  const topics = [...new Map(prompts.map((p) => [p.topic_id, { id: p.topic_id, name: p.topic }])).values()];
  const active = prompts.filter((p) => p.active);
  const retired = prompts.filter((p) => !p.active);
  const count = (tier) => active.filter((p) => p.tier <= tier).length;

  const Row = ({ p }) => (
    <div className="prompt-row">
      <input type="hidden" name={`seen_${p.id}`} value="1" />
      <input type="checkbox" name={`active_${p.id}`} defaultChecked={p.active} title="In use. Untick to retire." />
      <div>{p.text} <span className="muted">· {p.answers} answer{p.answers === 1 ? "" : "s"} so far</span></div>
      <span className="pill">{p.kind}</span>
      <select name={`tier_${p.id}`} defaultValue={p.tier}>
        {TIERS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
      </select>
    </div>
  );

  return (
    <main>
      <Header ctx={ctx} tab="settings" brands={brands} />
      {sp.saved ? <p className="ok-note">{sp.saved}</p> : null}
      {sp.error ? <p className="warn" style={{ marginBottom: 16 }}>{sp.error}</p> : null}

      <form method="post" action={`/api/brands/${brand.slug}/settings`}>
        <section className="card">
          <h2>The brand</h2>
          <p className="sub">Names are how mentions are spotted in answers; websites are how citations are counted.</p>
          <div className="stack">
            <label>Name<input name="name" defaultValue={brand.name} required /></label>
            <label>Website<input name="website" defaultValue={brand.website ?? ""} /></label>
            <label>Other names it goes by <span className="muted">(one per line)</span>
              <textarea name="aliases" rows={3} defaultValue={(self.aliases ?? []).join("\n")} />
            </label>
            <label>Websites it owns <span className="muted">(one per line)</span>
              <textarea name="domains" rows={2} defaultValue={(self.domains ?? []).join("\n")} />
            </label>
          </div>
        </section>

        <section className="card">
          <h2>Competitors</h2>
          <p className="sub">The brands this one is ranked against. A competitor with no website cannot have its citations counted.</p>
          {competitors.map((c) => (
            <div key={c.id} className="comp-row">
              <span />
              <div>
                <div className="comp-fields">
                  <label>Name<input name={`comp_name_${c.id}`} defaultValue={c.name} /></label>
                  <label>Other names<input name={`comp_aliases_${c.id}`} defaultValue={(c.aliases ?? []).join(", ")} /></label>
                  <label>Website{(c.domains ?? []).length ? "" : " (none on file)"}<input name={`comp_domains_${c.id}`} defaultValue={(c.domains ?? []).join(", ")} /></label>
                </div>
                <label className="muted"><input type="checkbox" name={`comp_remove_${c.id}`} /> Stop tracking this competitor</label>
              </div>
            </div>
          ))}
          <div style={{ marginTop: 14 }}><strong>Add competitors</strong></div>
          {[0, 1, 2].map((i) => (
            <div key={i} className="comp-fields" style={{ marginTop: 8 }}>
              <label>Name<input name={`new_comp_name_${i}`} /></label>
              <label>Other names<input name={`new_comp_aliases_${i}`} /></label>
              <label>Website<input name={`new_comp_domains_${i}`} /></label>
            </div>
          ))}
        </section>

        <section className="card">
          <h2>Verified facts</h2>
          <p className="sub">
            One true statement per line ({facts.length} on file). What the engines say is checked against these on the Accuracy tab.
            After changing them, the claims check has to be re-run to take effect; that is a paid step run from the command line.
          </p>
          <textarea name="facts" rows={Math.max(5, facts.length + 2)} defaultValue={facts.join("\n")} />
        </section>

        <button type="submit">Save brand settings</button>
        <span className="muted" style={{ marginLeft: 10 }}>Stored answers are re-scored against the new names. No engine is called.</span>
      </form>

      <section className="card" style={{ marginTop: 28 }}>
        <h2>Engines</h2>
        <p className="sub">Which engines have answered for this brand. An engine appears on the other tabs once a run includes it.</p>
        <table>
          <thead><tr><th>Engine</th><th>Status</th><th>Latest model</th><th className="num">Answers stored</th><th>Last asked</th></tr></thead>
          <tbody>
            {engineRows.map((e) => (
              <tr key={e.id}>
                <td>{e.label}</td>
                <td>{e.answers ? `✓ Has answers (latest in run #${e.run_id})` : e.run_id ? "✗ Asked, but no answer came back" : "– Not run yet for this brand"}</td>
                <td className="muted">{e.model ?? "–"}</td>
                <td className="num">{e.answers ?? 0}</td>
                <td className="muted">{e.last ? new Date(e.last).toISOString().slice(0, 10) : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card">
        <h2 id="share">View-only links</h2>
        <p className="sub">
          Anyone with a link can read this brand's report tabs without a password. They cannot see Settings, Business, other brands, or change anything.
          Treat a link like a password: send it only to the person it is for, and turn it off when they no longer need it.
        </p>
        {links.length ? (
          <table>
            <thead><tr><th>For</th><th>Link</th><th>Created</th><th></th></tr></thead>
            <tbody>
              {links.map((l) => (
                <tr key={l.id}>
                  <td>{l.label}</td>
                  <td>{l.revoked_at ? <span className="muted">Turned off {new Date(l.revoked_at).toISOString().slice(0, 10)}</span> : <input readOnly value={`${origin}/share/${l.token}`} style={{ width: "100%", minWidth: 280 }} />}</td>
                  <td className="muted">{new Date(l.created_at).toISOString().slice(0, 10)}</td>
                  <td>
                    {l.revoked_at ? null : (
                      <form method="post" action={`/api/brands/${brand.slug}/share`}>
                        <input type="hidden" name="revoke" value={l.id} />
                        <button type="submit">Turn off</button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        <form method="post" action={`/api/brands/${brand.slug}/share`} className="filters" style={{ marginTop: 12, marginBottom: 0 }}>
          <label>Who the link is for<input name="label" required maxLength={80} placeholder="Name or team" /></label>
          <button type="submit">Create view-only link</button>
        </form>
      </section>

      <section className="card">
        <h2>Report plans</h2>
        <p className="sub">A report plan is one business question in one market, with its own prompts and its own runs. Add one for another country, language or product line.</p>
        <table>
          <thead><tr><th>Report</th><th>Market</th><th>Question</th><th></th></tr></thead>
          <tbody>
            {ctx.reports.map((r) => (
              <tr key={r.id} className={r.id === report?.id ? "self" : ""}>
                <td>{r.name}</td>
                <td>{r.country}/{r.language}</td>
                <td className="muted">{r.question ?? "–"}</td>
                <td>{r.id === report?.id ? "Prompts shown below" : <a href={`/${brand.slug}/settings?report=${r.slug}`}>Edit its prompts</a>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <details>
          <summary>Add a report plan</summary>
          <form method="post" action={`/api/brands/${brand.slug}/reports`} className="stack" style={{ marginTop: 8 }}>
            <label>Report name<input name="name" required placeholder="Mexico visibility" /></label>
            <label>Question it answers<textarea name="question" rows={2} /></label>
            <label>Country code<input name="country" defaultValue="US" maxLength={2} style={{ width: 80 }} /></label>
            <label>Language code<input name="language" defaultValue="en" maxLength={2} style={{ width: 80 }} /></label>
            {report ? (
              <label className="muted"><input type="checkbox" name="copy_from" value={report.slug} /> Start with a copy of the prompts in "{report.name}" (only sensible for the same language)</label>
            ) : null}
            <div><button type="submit">Add report plan</button></div>
          </form>
        </details>
      </section>

      {report ? (
        <form method="post" action={`/api/brands/${brand.slug}/prompts`}>
          <input type="hidden" name="report" value={report.slug} />
          <section className="card">
            <h2>Prompts · {report.name}</h2>
            <p className="sub">
              A pulse run asks {count(1)} prompts, a standard run {count(2)}, a full run {count(3)}.
              Wording is fixed so runs stay comparable: to change a prompt, retire it and add a new one.
              Moving a prompt into or out of the pulse set changes what trend lines are measured on.
            </p>
            {topics.map((t) => {
              const list = active.filter((p) => p.topic_id === t.id);
              if (!list.length) return null;
              return (
                <div key={t.id} style={{ marginBottom: 14 }}>
                  <strong>{t.name}</strong>
                  {list.map((p) => <Row key={p.id} p={p} />)}
                </div>
              );
            })}
            {retired.length ? (
              <details>
                <summary>{retired.length} retired prompt{retired.length === 1 ? "" : "s"} (tick to bring back)</summary>
                {retired.map((p) => <Row key={p.id} p={p} />)}
              </details>
            ) : null}
          </section>

          <section className="card">
            <h2>Add a prompt</h2>
            <div className="stack">
              <label>Prompt, as a buyer would type it<textarea name="new_text" rows={2} /></label>
              <label>Topic
                <select name="new_topic" defaultValue="">
                  <option value="">New topic (name it below)</option>
                  {topics.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </label>
              <label>New topic name <span className="muted">(only if adding a topic)</span><input name="new_topic_name" /></label>
              <label>Kind
                <select name="new_kind" defaultValue="neutral">
                  <option value="neutral">Neutral (does not name the brand)</option>
                  <option value="branded">Branded (names the brand)</option>
                </select>
              </label>
              <label>Used in
                <select name="new_tier" defaultValue={2}>
                  {TIERS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                </select>
              </label>
            </div>
          </section>

          <button type="submit">Save prompts</button>
        </form>
      ) : null}
    </main>
  );
}
