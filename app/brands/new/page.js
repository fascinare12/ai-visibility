import { query } from "../../../src/db.js";
import { EST_ONBOARD_COST } from "../../../src/onboard.js";

export const dynamic = "force-dynamic";

const STATUS = { researching: "Research did not finish", ready: "Ready for your review", failed: "Research failed", approved: "Added" };

export default async function NewBrand({ searchParams }) {
  const { error } = await searchParams;
  const drafts = await query(`SELECT id, name, website, status, brand_slug, created_at FROM brand_drafts ORDER BY id DESC LIMIT 20`);
  const canResearch = Boolean(process.env.ANTHROPIC_API_KEY);

  return (
    <main>
      <header className="top">
        <div>
          <h1>Add a brand</h1>
          <p className="sub"><a href="/">← Back to the dashboard</a></p>
        </div>
      </header>

      <section className="card">
        <h2>How this works</h2>
        <ol className="steps">
          <li><strong>You give a name and website.</strong> Add a sentence on what the business sells and where, if the website does not make it obvious.</li>
          <li><strong>Research.</strong> The tool reads the website and the wider web, then proposes the names the brand goes by, its competitors, the topics buyers ask about, a set of prompts, and facts to confirm. This takes one to three minutes and costs about ${EST_ONBOARD_COST.toFixed(2)}.</li>
          <li><strong>You review and edit.</strong> Untick anything wrong, reword prompts, add competitors, and tick the facts that are true. Nothing is saved as a brand until you approve.</li>
          <li><strong>Approve.</strong> The brand appears in the brand menu with its prompts ready. No audit is run and no engine is called until you start a run.</li>
        </ol>
      </section>

      <section className="card">
        <h2>New brand</h2>
        {error ? <p className="warn" style={{ marginBottom: 12 }}>{error}</p> : null}
        {canResearch ? (
          <form method="post" action="/api/brands/draft" className="stack">
            <label>Brand name<input name="name" required maxLength={120} placeholder="Your brand" /></label>
            <label>Website<input name="website" required maxLength={200} placeholder="https://www.example.com" /></label>
            <label>
              Anything the research should know <span className="muted">(optional)</span>
              <textarea name="notes" rows={3} maxLength={1500} placeholder="What it sells, where its customers are, competitors you already know of." />
            </label>
            <div>
              <button type="submit">Research this brand (about ${EST_ONBOARD_COST.toFixed(2)})</button>
              <span className="muted" style={{ marginLeft: 10 }}>The page will wait one to three minutes. Keep it open.</span>
            </div>
          </form>
        ) : (
          <p className="warn">Research needs the Anthropic key. Add ANTHROPIC_API_KEY to this site's settings in Vercel, then redeploy.</p>
        )}
      </section>

      {drafts.length ? (
        <section className="card">
          <h2>Brands in progress</h2>
          <table>
            <thead><tr><th>Brand</th><th>Website</th><th>Status</th><th>Started</th><th></th></tr></thead>
            <tbody>
              {drafts.map((d) => (
                <tr key={d.id}>
                  <td>{d.name}</td>
                  <td className="muted">{d.website}</td>
                  <td>{STATUS[d.status] ?? d.status}</td>
                  <td className="muted">{new Date(d.created_at).toISOString().slice(0, 10)}</td>
                  <td>
                    {d.status === "approved" ? <a href={`/${d.brand_slug}`}>Open</a> : <a href={`/brands/draft/${d.id}`}>{d.status === "ready" ? "Review" : "View"}</a>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}
    </main>
  );
}
