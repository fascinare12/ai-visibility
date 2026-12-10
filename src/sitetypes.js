// Sorts the websites the engines cite, other than the brand's own and its
// listed competitors', into kinds: another company in the same business, or
// one of several generic kinds. Uses the website's name and the titles of the
// pages the engines read from it; it does not visit the sites.
import Anthropic from "@anthropic-ai/sdk";
import { query } from "./db.js";
import { ownsDomain } from "./analyze.js";

export const siteModel = () => process.env.SITETYPE_MODEL || "claude-opus-5-5";
const RATES = { inputPerMTok: 4, outputPerMTok: 20 };
const CHUNK = 150;

export const KINDS = {
  other_company: "Other company in your industry",
  supplier: "Supplier or adjacent business",
  directory: "Directory or marketplace",
  publication: "Trade publication or news",
  reference: "Reference, education or government",
  community: "Social, video or forum",
  other: "Other",
};

// Websites in a brand's runs that belong to nobody on its list and have no kind yet.
export async function unsorted(brand, entities, redo = false) {
  const rows = await query(
    `SELECT s.domain, count(*)::int AS n, (array_agg(DISTINCT s.title) FILTER (WHERE s.title IS NOT NULL AND s.title <> ''))[1:3] AS titles
     FROM answer_sources s JOIN answers a ON a.id = s.answer_id JOIN runs r ON r.id = a.run_id JOIN reports rp ON rp.id = r.report_id
     WHERE rp.brand_id = $1 GROUP BY s.domain`,
    [brand.id],
  );
  const have = redo ? new Set() : new Set((await query(`SELECT domain FROM site_kinds WHERE brand_id = $1`, [brand.id])).map((r) => r.domain));
  return rows.filter((r) => !have.has(r.domain) && !entities.some((e) => ownsDomain(e, r.domain))).sort((a, b) => b.n - a.n);
}

export function previewSort(list) {
  const inTok = list.reduce((n, d) => n + 12 + (d.titles ?? []).join(" ").length / 4, 0) + Math.ceil(list.length / CHUNK) * 600;
  const outTok = list.length * 28 * 1.6;
  return { sites: list.length, calls: Math.ceil(list.length / CHUNK), est: (inTok / 1e6) * RATES.inputPerMTok + (outTok / 1e6) * RATES.outputPerMTok };
}

const SCHEMA = {
  type: "object", additionalProperties: false, required: ["sites"],
  properties: { sites: { type: "array", items: {
    type: "object", additionalProperties: false, required: ["n", "kind", "company"],
    properties: { n: { type: "integer" }, kind: { type: "string", enum: Object.keys(KINDS) }, company: { type: "string" } },
  } } },
};

export async function sortSites(brand, entities, list, onProgress) {
  const client = new Anthropic();
  const profile = brand.profile ?? {};
  const about = [profile.summary, entities.filter((e) => !e.is_self).length ? `Its listed competitors: ${entities.filter((e) => !e.is_self).map((e) => e.name).join(", ")}.` : ""].filter(Boolean).join(" ");
  let cost = 0;
  const tally = {};
  for (let i = 0; i < list.length; i += CHUNK) {
    const chunk = list.slice(i, i + CHUNK);
    const lines = chunk.map((d, j) => `${j + 1}. ${d.domain}${(d.titles ?? []).length ? ` | ${d.titles.map((t) => t.slice(0, 90)).join(" | ")}` : ""}`).join("\n");
    const res = await client.messages.stream({
      model: siteModel(),
      max_tokens: 16000,
      thinking: { type: "adaptive" },
      output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
      messages: [{ role: "user", content: `AI assistants cited these websites when answering buyers' questions in the market of ${brand.name} (${brand.website ?? "no website"}). ${about}

Sort each website into one kind, judging from its name and the page titles shown after it:

- other_company: a company that sells the same kind of product or service as ${brand.name}, so a buyer could choose it instead. Give the company's name in "company".
- supplier: a company in or near the industry that is not an alternative to ${brand.name}: equipment and machine makers, material suppliers, software, consultants, customers, staffing. Give its name in "company".
- directory: supplier directories, marketplaces, sourcing and business-data listings.
- publication: trade magazines, industry associations' news, blogs and news sites that are not a seller's own.
- reference: encyclopedias, standards bodies, universities, government, patents, research.
- community: social networks, video sites, forums, question-and-answer sites.
- other: anything else, or not enough to tell.

Leave "company" empty for the last five kinds. When unsure between other_company and supplier, use supplier unless the titles show it makes the same kind of product. Return one entry per website, using its number as "n".

<websites>
${lines}
</websites>` }],
    }).finalMessage();
    if (res.stop_reason !== "end_turn") throw new Error(`Sorting stopped early (${res.stop_reason}).`);
    cost += (res.usage.input_tokens / 1e6) * RATES.inputPerMTok + (res.usage.output_tokens / 1e6) * RATES.outputPerMTok;
    const out = JSON.parse(res.content.filter((b) => b.type === "text").map((b) => b.text).join("")).sites;
    const byN = new Map(out.map((x) => [x.n, x]));
    for (const [j, d] of chunk.entries()) {
      const v = byN.get(j + 1) ?? { kind: "other", company: "" };
      tally[v.kind] = (tally[v.kind] ?? 0) + 1;
      await query(
        `INSERT INTO site_kinds (brand_id, domain, kind, company) VALUES ($1,$2,$3,$4)
         ON CONFLICT (brand_id, domain) DO UPDATE SET kind = EXCLUDED.kind, company = EXCLUDED.company, sorted_at = now()`,
        [brand.id, d.domain, v.kind, v.company?.trim() || null],
      );
    }
    onProgress?.(Math.min(i + CHUNK, list.length), list.length);
  }
  return { cost, tally };
}

export async function loadKinds(brandId) {
  const rows = await query(`SELECT domain, kind, company FROM site_kinds WHERE brand_id = $1`, [brandId]);
  return new Map(rows.map((r) => [r.domain, r]));
}
