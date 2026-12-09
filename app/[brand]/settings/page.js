import { notFound } from "next/navigation";
import { listBrands, loadContext } from "../../../lib/data.js";
import { query } from "../../../src/db.js";
import { Header } from "../../ui.js";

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

      {report ? (
        <form method="post" action={`/api/brands/${brand.slug}/prompts`} style={{ marginTop: 28 }}>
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
