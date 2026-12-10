import { notFound } from "next/navigation";
import { listBrands, loadContext } from "../../../lib/data.js";
import { listActions, ACTION_TYPES, PRIORITIES, STATUSES } from "../../../src/strategy.js";
import { Header } from "../../ui.js";
import { Evidence } from "../strategy/page.js";

export const dynamic = "force-dynamic";

export default async function Actions({ params, searchParams }) {
  const { brand: slug } = await params;
  const sp = await searchParams;
  const [ctx, brands] = await Promise.all([loadContext(slug, sp), listBrands()]);
  if (!ctx) notFound();
  const { report, viewer } = ctx;
  const all = report ? await listActions(report.id) : [];
  const status = STATUSES[sp.status] ? sp.status : "";
  const type = ACTION_TYPES[sp.type] ? sp.type : "";
  const actions = all.filter((a) => (!status || a.status === status) && (!type || a.type === type));
  const count = (s) => all.filter((a) => a.status === s).length;

  return (
    <main>
      <Header ctx={ctx} tab="actions" brands={brands} />
      {sp.saved ? <p className="ok-note">{sp.saved}</p> : null}

      <div className="tiles">
        {Object.entries(STATUSES).map(([k, label]) => (
          <div key={k} className="tile"><div className="label">{label}</div><div className="value">{count(k)}</div></div>
        ))}
      </div>

      <form className="filters" method="get">
        <input type="hidden" name="report" value={report?.slug ?? ""} />
        <label>Status
          <select name="status" defaultValue={status}>
            <option value="">All statuses</option>
            {Object.entries(STATUSES).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </label>
        <label>Type
          <select name="type" defaultValue={type}>
            <option value="">All types</option>
            {Object.entries(ACTION_TYPES).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
        </label>
        <button type="submit">Show</button>
        {viewer ? null : <a href={`/api/brands/${slug}/actions?report=${report?.slug ?? ""}`} className="button-link">Download as CSV</a>}
      </form>

      {report ? (
        <form method="post" action={`/api/brands/${slug}/actions`}>
          <input type="hidden" name="report" value={report.slug} />
          <section className="card">
            <h2>Actions</h2>
            <p className="sub">
              {all.length
                ? (viewer ? "What to do about what the audit found, most valuable first." : "Change a status or add a note, then save. Actions you have started, finished or dismissed survive a rewrite of the analysis.")
                : "No actions yet. Write an analysis on the Strategy tab, or add your own below."}
            </p>
            {actions.map((a) => (
              <div key={a.id} className={`action ${a.status}`}>
                <div className="action-head">
                  <strong>{a.title}</strong>
                  <span className="pill">{ACTION_TYPES[a.type] ?? a.type}</span>
                </div>
                {a.target ? <div className="muted">Aimed at: {a.target}</div> : null}
                {a.why ? <p><strong>Why.</strong> {a.why}</p> : null}
                {a.how ? <p><strong>How.</strong> {a.how}</p> : null}
                {a.run_id ? <Evidence slug={slug} report={report.slug} runId={a.run_id} e={a.evidence} /> : null}
                {viewer ? (
                  <div className="muted">Status: {STATUSES[a.status]} · Priority: {a.priority}{a.notes ? ` · ${a.notes}` : ""}</div>
                ) : <div className="action-edit">
                  <label>Status
                    <select name={`status_${a.id}`} defaultValue={a.status}>
                      {Object.entries(STATUSES).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                    </select>
                  </label>
                  <label>Priority
                    <select name={`priority_${a.id}`} defaultValue={a.priority}>
                      {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
                    </select>
                  </label>
                  <label className="grow">Notes<input name={`notes_${a.id}`} defaultValue={a.notes ?? ""} /></label>
                </div>}
              </div>
            ))}
            {all.length && !actions.length ? <p className="muted">No actions match these filters.</p> : null}
          </section>

          {viewer ? null : <section className="card">
            <details>
              <summary>Add your own action</summary>
              <div className="stack" style={{ marginTop: 8 }}>
                <label>Action<input name="new_title" placeholder="Start with a verb" /></label>
                <label>Type
                  <select name="new_type" defaultValue="create_content">
                    {Object.entries(ACTION_TYPES).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                  </select>
                </label>
                <label>Priority
                  <select name="new_priority" defaultValue="medium">
                    {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
                  </select>
                </label>
                <label>Aimed at<input name="new_target" /></label>
                <label>Why<textarea name="new_why" rows={2} /></label>
                <label>How<textarea name="new_how" rows={2} /></label>
              </div>
            </details>
          </section>}

          {viewer ? null : <button type="submit">Save changes</button>}
        </form>
      ) : null}
    </main>
  );
}
