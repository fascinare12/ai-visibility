import { notFound } from "next/navigation";
import { one } from "../../../../src/db.js";
import { slugify, EST_ONBOARD_COST } from "../../../../src/onboard.js";

export const dynamic = "force-dynamic";

const TIERS = [[1, "Pulse (every run)"], [2, "Standard and full"], [3, "Full only"]];

export default async function Draft({ params, searchParams }) {
  const { id } = await params;
  const { error } = await searchParams;
  const d = await one(`SELECT * FROM brand_drafts WHERE id = $1`, [Number(id) || 0]);
  if (!d) notFound();
  const p = d.proposal;

  return (
    <main>
      <header className="top">
        <div>
          <h1>{d.name}</h1>
          <p className="sub"><a href="/brands/new">← All brands in progress</a> · {d.website} · research cost ${Number(d.cost_usd ?? 0).toFixed(2)}</p>
        </div>
      </header>
      {error ? <p className="warn" style={{ marginBottom: 16 }}>{error}</p> : null}

      {d.status === "approved" ? (
        <section className="card"><h2>Added</h2><p>This brand has been added. <a href={`/${d.brand_slug}`}>Open its dashboard</a>.</p></section>
      ) : d.status !== "ready" ? (
        <section className="card">
          <h2>{d.status === "failed" ? "Research failed" : "Research did not finish"}</h2>
          <p className="sub">{d.error ?? "The research step stopped before producing a proposal, usually because it ran out of time."}</p>
          <form method="post" action={`/api/brands/draft/${d.id}/retry`}>
            <button type="submit">Run the research again (about ${EST_ONBOARD_COST.toFixed(2)})</button>
          </form>
        </section>
      ) : (
        <form method="post" action={`/api/brands/draft/${d.id}/approve`}>
          <section className="card">
            <h2>The brand</h2>
            <p className="sub">{p.summary} <span className="muted">Reach: {p.reach}.</span></p>
            <div className="stack">
              <label>Name<input name="name" defaultValue={d.name} required /></label>
              <label>Short name for the web address<input name="slug" defaultValue={slugify(d.name)} required /></label>
              <label>Website<input name="website" defaultValue={d.website} /></label>
              <label>Other names it goes by <span className="muted">(one per line; used to spot mentions)</span>
                <textarea name="aliases" rows={3} defaultValue={(p.aliases ?? []).join("\n")} />
              </label>
              <label>Websites it owns <span className="muted">(one per line; used to count citations)</span>
                <textarea name="domains" rows={2} defaultValue={(p.domains ?? []).join("\n")} />
              </label>
            </div>
          </section>

          <section className="card">
            <h2>Competitors</h2>
            <p className="sub">Untick any that are not real competitors. Names and websites can be corrected.</p>
            {(p.competitors ?? []).map((c, i) => (
              <div key={i} className="comp-row">
                <input type="checkbox" name={`comp_keep_${i}`} defaultChecked title="Keep this competitor" />
                <div>
                  <div className="comp-fields">
                    <label>Name<input name={`comp_name_${i}`} defaultValue={c.name} /></label>
                    <label>Other names<input name={`comp_aliases_${i}`} defaultValue={(c.aliases ?? []).join(", ")} /></label>
                    <label>Website<input name={`comp_domains_${i}`} defaultValue={(c.domains ?? []).join(", ")} /></label>
                  </div>
                  <div className="muted">{c.why}</div>
                </div>
              </div>
            ))}
            <div className="stack" style={{ marginTop: 12 }}>
              <label>Add competitors <span className="muted">(one name per line)</span><textarea name="extra_competitors" rows={2} /></label>
            </div>
          </section>

          <section className="card">
            <h2>First report</h2>
            <div className="stack">
              <label>Report name<input name="report_name" defaultValue={p.report?.name} /></label>
              <label>Question it answers<textarea name="report_question" rows={2} defaultValue={p.report?.question} /></label>
              <label>Country code<input name="country" defaultValue={p.report?.country ?? "US"} maxLength={2} style={{ width: 80 }} /></label>
              <label>Language code<input name="language" defaultValue={p.report?.language ?? "en"} maxLength={2} style={{ width: 80 }} /></label>
            </div>
          </section>

          <section className="card">
            <h2>Topics and prompts</h2>
            <p className="sub">
              These are the questions put to each engine. Once a brand is approved, prompt wording is fixed so later runs stay comparable, so reword them now.
              Neutral prompts should never name the brand.
            </p>
            {(p.topics ?? []).map((t, ti) => (
              <div key={ti} style={{ marginBottom: 16 }}>
                <input name={`topic_name_${ti}`} defaultValue={t.name} style={{ fontWeight: 600, width: "100%", marginBottom: 6 }} />
                {t.prompts.map((pr, pi) => (
                  <div key={pi} className="prompt-row">
                    <input type="checkbox" name={`p_keep_${ti}_${pi}`} defaultChecked title="Keep this prompt" />
                    <textarea name={`p_text_${ti}_${pi}`} rows={2} defaultValue={pr.text} />
                    <input type="hidden" name={`p_kind_${ti}_${pi}`} value={pr.kind} />
                    <span className="pill">{pr.kind}</span>
                    <select name={`p_tier_${ti}_${pi}`} defaultValue={pr.tier}>
                      {TIERS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                    </select>
                  </div>
                ))}
              </div>
            ))}
          </section>

          <section className="card">
            <h2>Facts to confirm</h2>
            <p className="sub">Tick only the statements you know are true. They become this brand's verified facts, used to check what the engines say. Leave anything doubtful unticked.</p>
            {(p.facts_to_confirm ?? []).map((f, i) => (
              <div key={i} className="prompt-row">
                <input type="checkbox" name={`fact_keep_${i}`} />
                <textarea name={`fact_text_${i}`} rows={1} defaultValue={f} />
              </div>
            ))}
          </section>

          <button type="submit">Approve and add this brand</button>
          <span className="muted" style={{ marginLeft: 10 }}>Adds the brand and its prompts. No audit is run.</span>
        </form>
      )}

      {d.brief ? (
        <section className="card" style={{ marginTop: 16 }}>
          <details><summary>Research notes</summary><div className="answer">{d.brief}</div></details>
        </section>
      ) : null}
    </main>
  );
}
