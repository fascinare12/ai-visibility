// Brand onboarding: from a name and website to a proposed profile
// (competitors, topics, prompts, facts to confirm) that a person reviews,
// edits and approves before anything is saved as a brand.
import Anthropic from "@anthropic-ai/sdk";
import { query, one } from "./db.js";
import { saveBrand } from "./brand.js";
import { domainOf } from "./analyze.js";

export const onboardModel = () => process.env.ONBOARD_MODEL || "claude-opus-5-5";
export const EST_ONBOARD_COST = 0.8;
const RATES = { inputPerMTok: 4, outputPerMTok: 20, perSearch: 0.01 };
const usd = (u) =>
  ((u?.input_tokens ?? 0) / 1e6) * RATES.inputPerMTok +
  ((u?.output_tokens ?? 0) / 1e6) * RATES.outputPerMTok +
  (u?.server_tool_use?.web_search_requests ?? 0) * RATES.perSearch;

export const slugify = (name) =>
  name.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "brand";

// Step 1: read the public web about the business. Returns a written brief.
export async function research({ name, website, notes }) {
  const client = new Anthropic();
  const messages = [{
    role: "user",
    content: `Research this business so we can audit how AI assistants (ChatGPT, Claude, Gemini, Perplexity, Google AI Overviews) describe and recommend it.

Business: ${name}
Website: ${website}
${notes ? `What the owner told us: ${notes}\n` : ""}
Use web search. Read the business's own website first, then look for how it appears elsewhere. Write a brief covering:

1. What it sells and to whom. Say whether buyers find it locally (a shop, studio, practice or service area) or nationally/internationally, and name the city, region or countries that matter.
2. The names it goes by (legal name, short names, former names) and every website domain it owns.
3. Its 6 to 10 closest competitors for the same buyers: for a local business, real competitors in the same area; for a national one, the companies a buyer would shortlist against it. Give each one's name, website domain, and one line on why it competes.
4. The 6 to 8 topics a prospective buyer would ask an AI assistant about before choosing a business like this, in the buyer's own words.
5. Concrete facts the business states about itself (locations, founding year, sizes, numbers, services, certifications) that an AI assistant might repeat or get wrong.

Only include competitors and domains you actually found. If something is unclear or you could not confirm it, say so plainly.`,
  }];
  let brief = "";
  let cost = 0;
  for (let turn = 0; turn < 6; turn++) {
    const msg = await client.messages
      .stream({
        model: onboardModel(),
        max_tokens: 16000,
        thinking: { type: "adaptive" },
        output_config: { effort: "medium" },
        tools: [{ type: "web_search_20260318", name: "web_search", max_uses: 8 }],
        messages,
      })
      .finalMessage();
    cost += usd(msg.usage);
    brief += msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    if (msg.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: msg.content });
      continue;
    }
    if (msg.stop_reason === "refusal") throw new Error("The research model declined this request.");
    break;
  }
  if (!brief.trim()) throw new Error("Research returned no text.");
  return { brief, cost };
}

const str = { type: "string" };
const list = (items) => ({ type: "array", items });
const obj = (properties) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const PROPOSAL_SCHEMA = obj({
  summary: str,
  reach: { type: "string", enum: ["local", "regional", "national", "international"] },
  aliases: list(str),
  domains: list(str),
  competitors: list(obj({ name: str, aliases: list(str), domains: list(str), why: str })),
  report: obj({ name: str, question: str, country: str, language: str }),
  topics: list(obj({
    name: str,
    prompts: list(obj({ text: str, kind: { type: "string", enum: ["neutral", "branded"] }, tier: { type: "integer", enum: [1, 2, 3] } })),
  })),
  facts_to_confirm: list(str),
});

// Step 2: turn the brief into a structured proposal. No web access here.
export async function propose({ name, website, notes, brief }) {
  const client = new Anthropic();
  const res = await client.messages.create({
    model: onboardModel(),
    max_tokens: 16000,
    thinking: { type: "adaptive" },
    output_config: { effort: "medium", format: { type: "json_schema", schema: PROPOSAL_SCHEMA } },
    system: `You turn a research brief about a business into the setup for an AI-visibility audit of that business. Use only what the brief and the owner's notes say; never invent competitors, domains or facts.

Field guide:
- summary: two sentences on what the business is and who buys from it.
- reach: how buyers find it.
- aliases: other names people use for the business, most specific first. Do not repeat the main name. Leave out any alias that is also an ordinary word or phrase on its own.
- domains: bare domains it owns (example.com), no "www", no paths.
- competitors: 6 to 10, each with the aliases and bare domains the brief supports. Use an empty list where the brief gives none.
- report: the first audit to run. "question" is the one business question it answers. "country" is a two-letter code (US, CA, MX); "language" is a two-letter code (en, es).
- topics: 6 to 8 buyer topics. For each: two "neutral" prompts at tier 1 and one "neutral" prompt at tier 2. Then one final topic named "Brand (named directly)" with two "branded" prompts at tier 1.
- facts_to_confirm: single-sentence factual statements about the business from the brief, for the owner to confirm or reject.

Writing the prompts is the part that matters most. Each prompt is what a real prospective buyer would type to an AI assistant when looking for a business like this, in everyday words, as one or two sentences. Neutral prompts must never name this business or hint at it; they describe the need and ask who to use or what to choose. For a local or regional business, include the city or area in the neutral prompts the way a local would. Branded prompts name the business and ask what it is known for, or whether it is a good choice and what the alternatives are. Vary the prompts: different needs, situations and wording, not one template repeated.`,
    messages: [{
      role: "user",
      content: `Business: ${name}\nWebsite: ${website}\n${notes ? `Owner's notes: ${notes}\n` : ""}\n<brief>\n${brief}\n</brief>`,
    }],
  });
  if (res.stop_reason === "refusal") throw new Error("The model declined to build a proposal.");
  const text = res.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  return { proposal: JSON.parse(text), cost: usd(res.usage) };
}

export async function createDraft({ name, website, notes }) {
  return one(
    `INSERT INTO brand_drafts (name, website, notes, status) VALUES ($1,$2,$3,'researching') RETURNING id`,
    [name, website, notes || null],
  );
}

// Runs both steps for a draft and stores the outcome, success or failure.
export async function runDraft(id) {
  const d = await one(`SELECT * FROM brand_drafts WHERE id = $1`, [id]);
  if (!d) throw new Error(`No draft ${id}`);
  await query(`UPDATE brand_drafts SET status = 'researching', error = NULL WHERE id = $1`, [id]);
  let cost = Number(d.cost_usd ?? 0);
  try {
    const r = await research(d);
    cost += r.cost;
    await query(`UPDATE brand_drafts SET brief = $2, cost_usd = $3 WHERE id = $1`, [id, r.brief, cost]);
    const p = await propose({ ...d, brief: r.brief });
    cost += p.cost;
    await query(`UPDATE brand_drafts SET proposal = $2::jsonb, cost_usd = $3, status = 'ready' WHERE id = $1`, [
      id, JSON.stringify(p.proposal), cost,
    ]);
    return { ok: true, cost };
  } catch (err) {
    await query(`UPDATE brand_drafts SET status = 'failed', error = $2, cost_usd = $3 WHERE id = $1`, [
      id, String(err?.message ?? err).slice(0, 1000), cost,
    ]);
    return { ok: false, cost, error: err };
  }
}

const lines = (v) => String(v ?? "").split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
const domains = (v) => [...new Set(lines(v).map((d) => domainOf(/^https?:/i.test(d) ? d : `https://${d}`)).filter(Boolean))];

// Builds the brand profile from the reviewed form. Only ticked rows are kept.
export function brandFromForm(form, draft) {
  const get = (k) => (form.get(k) ?? "").toString().trim();
  const p = draft.proposal;
  const name = get("name") || draft.name;

  const competitors = [];
  (p.competitors ?? []).forEach((_, i) => {
    if (!form.get(`comp_keep_${i}`) || !get(`comp_name_${i}`)) return;
    competitors.push({ name: get(`comp_name_${i}`), aliases: lines(get(`comp_aliases_${i}`)), domains: domains(get(`comp_domains_${i}`)) });
  });
  for (const extra of lines(get("extra_competitors"))) competitors.push({ name: extra, aliases: [], domains: [] });

  const topics = [];
  (p.topics ?? []).forEach((t, ti) => {
    const prompts = [];
    t.prompts.forEach((_, pi) => {
      const text = get(`p_text_${ti}_${pi}`);
      if (!form.get(`p_keep_${ti}_${pi}`) || !text) return;
      prompts.push({ text, kind: get(`p_kind_${ti}_${pi}`) === "branded" ? "branded" : "neutral", tier: Number(get(`p_tier_${ti}_${pi}`)) || 3 });
    });
    if (prompts.length) topics.push({ name: get(`topic_name_${ti}`) || t.name, prompts });
  });

  const facts = [];
  (p.facts_to_confirm ?? []).forEach((_, i) => {
    if (form.get(`fact_keep_${i}`) && get(`fact_text_${i}`)) facts.push(get(`fact_text_${i}`));
  });

  return {
    slug: slugify(get("slug") || name),
    name,
    website: get("website") || draft.website,
    notes: p.summary,
    reach: p.reach,
    facts,
    self: { aliases: lines(get("aliases")).filter((a) => a.toLowerCase() !== name.toLowerCase()), domains: domains(get("domains")) },
    competitors,
    reports: [{
      slug: "baseline",
      name: get("report_name") || "Baseline visibility",
      question: get("report_question"),
      country: (get("country") || "US").toUpperCase().slice(0, 2),
      language: (get("language") || "en").toLowerCase().slice(0, 2),
      topics,
    }],
  };
}

export async function approveDraft(id, form) {
  const draft = await one(`SELECT * FROM brand_drafts WHERE id = $1`, [id]);
  if (!draft || draft.status !== "ready") throw new Error("This draft is not ready to approve.");
  const brand = brandFromForm(form, draft);
  if (!brand.reports[0].topics.length) throw new Error("Keep at least one prompt.");
  const taken = await one(`SELECT 1 AS x FROM brands WHERE slug = $1`, [brand.slug]);
  if (["brands", "api", "login", "draft", "icon.svg"].includes(brand.slug)) throw new Error(`"${brand.slug}" is reserved. Change the short name and try again.`);
  if (taken) throw new Error(`A brand with the address "${brand.slug}" already exists. Change the short name and try again.`);
  await saveBrand(brand);
  await query(`UPDATE brand_drafts SET status = 'approved', brand_slug = $2 WHERE id = $1`, [id, brand.slug]);
  return brand;
}
