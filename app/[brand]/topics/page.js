import { notFound } from "next/navigation";
import { listBrands, loadContext, loadOverview, loadAnswers } from "../../../lib/data.js";
import { Header, Filters, Empty, Heat } from "../../ui.js";

export const dynamic = "force-dynamic";

export default async function Topics({ params, searchParams }) {
  const { brand: slug } = await params;
  const sp = await searchParams;
  const [ctx, brands] = await Promise.all([loadContext(slug, sp), listBrands()]);
  if (!ctx) notFound();
  if (!ctx.run) return <Empty ctx={ctx} brands={brands} />;

  const [{ comparison }, { selfName, prompts }] = await Promise.all([loadOverview(ctx), loadAnswers(ctx)]);
  const engines = comparison.rows;
  const topicNames = [...new Set(prompts.map((p) => p.topic))];
  const cell = (row, topic) => row.topics.find((t) => t.name === topic);

  // Filters for the prompt list below. The topic table always shows everything.
  const topic = topicNames.includes(sp.topic) ? sp.topic : "";
  const kind = ["neutral", "branded"].includes(sp.kind) ? sp.kind : "";
  const result = ["missed", "none", "all"].includes(sp.result) ? sp.result : "";
  const named = (p) => p.answers.filter((a) => a.status === "ok" && a.mentionsSelf).length;
  const given = (p) => p.answers.filter((a) => a.status === "ok").length;
  const shown = prompts.filter((p) =>
    (!topic || p.topic === topic) &&
    (!kind || p.kind === kind) &&
    (!result ||
      (result === "missed" && named(p) < given(p)) ||
      (result === "none" && given(p) > 0 && named(p) === 0) ||
      (result === "all" && given(p) > 0 && named(p) === given(p))));

  return (
    <main>
      <Header ctx={ctx} tab="topics" brands={brands} />
      <Filters ctx={ctx} showEngine={false}>
        <label>
          Topic
          <select name="topic" defaultValue={topic}>
            <option value="">All topics</option>
            {topicNames.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </label>
        <label>
          Prompt kind
          <select name="kind" defaultValue={kind}>
            <option value="">Neutral and branded</option>
            <option value="neutral">Neutral only</option>
            <option value="branded">Branded only</option>
          </select>
        </label>
        <label>
          Result
          <select name="result" defaultValue={result}>
            <option value="">Any result</option>
            <option value="missed">Missed by at least one engine</option>
            <option value="none">Named by no engine</option>
            <option value="all">Named by every engine</option>
          </select>
        </label>
      </Filters>

      <section className="card">
        <h2>Topics by engine</h2>
        <p className="sub">Answers that name {selfName}, out of answers given. Darker means a larger share.</p>
        <table>
          <thead>
            <tr><th>Topic</th>{engines.map((e) => <th key={e.engine} style={{ textAlign: "center" }}>{e.engine}</th>)}</tr>
          </thead>
          <tbody>
            {topicNames.map((t) => (
              <tr key={t}>
                <td>{t}</td>
                {engines.map((e) => {
                  const x = cell(e, t);
                  return <Heat key={e.engine} n={x?.mentioned ?? 0} d={x?.answers ?? 0} />;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="card">
        <h2>Prompts and answers</h2>
        <p className="sub">
          Open a prompt to read what each engine said. A solid pill means the answer named {selfName}.
          {shown.length !== prompts.length ? ` Showing ${shown.length} of ${prompts.length} prompts.` : ""}
        </p>
        {shown.length ? null : <p className="muted">No prompts match these filters.</p>}
        {shown.map((p) => (
          <details key={p.id} id={`p${p.id}`} open={String(p.id) === sp.open}>
            <summary>
              {p.answers.map((a) => (
                <span key={a.id} className={`pill ${a.mentionsSelf ? "yes" : ""}`} title={a.mentionsSelf ? "Named the brand" : "Did not name the brand"}>
                  {a.mentionsSelf ? "✓" : "✗"} {a.engine}
                </span>
              ))}
              {p.text} <span className="muted">· {p.topic} · {p.kind} · #{p.id}</span>
            </summary>
            {p.answers.map((a) => (
              <div key={a.id} className="engine-block">
                <strong>{a.engine}</strong> <span className="muted">{a.model}</span>
                {a.status !== "ok" ? <span className="muted"> · {a.status === "no_answer" ? "no AI answer shown" : a.status}{a.error ? `: ${a.error}` : ""}</span> : null}
                <div className="muted">
                  {a.others.length ? `Also named: ${a.others.join(", ")}. ` : ""}
                  {a.citedDomains.length ? `Cited: ${a.citedDomains.join(", ")}` : ""}
                </div>
                {a.text ? <div className="answer">{a.text}</div> : null}
              </div>
            ))}
          </details>
        ))}
      </section>
    </main>
  );
}
