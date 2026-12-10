// Checks what the engines claim about a brand against the brand's own website,
// so a person only has to review the exceptions.
//   1. readSite: fetch the site's pages (free) and keep their text.
//   2. checkClaims: AI sorts each claim into matches / conflicts / not found,
//      with the page and wording it relied on, and writes a short list of
//      facts the website states plus places where the website disagrees with
//      itself. Costs a little, so it is previewed first.
// "Matches the website" is not the same as "true": the website is one of the
// sources the engines read. A person still settles conflicts.
import Anthropic from "@anthropic-ai/sdk";
import { query, one } from "./db.js";

export const checkModel = () => process.env.FACTCHECK_MODEL || "claude-opus-5-5";
const RATES = { inputPerMTok: 4, outputPerMTok: 20, cacheWrite: 1.25, cacheRead: 0.1 };
const UA = "Mozilla/5.0 (compatible; site-reader/1.0)";
const MAX_PAGES = 150;
const PAGE_CHARS = 7000;
const SITE_CHARS = 340000;
const CHUNK = 90;

async function get(url, ms = 12000) {
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html,application/xml,text/xml,*/*" }, redirect: "follow", signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error(`${res.status}`);
  return { text: await res.text(), type: res.headers.get("content-type") ?? "", url: res.url };
}

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", reg: "®", trade: "™", copy: "©" };
const decode = (s) =>
  s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);

export function pageText(html) {
  const title = decode((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "").replace(/\s+/g, " ").trim());
  const body = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|nav|header|footer|form|iframe|template)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section)\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  const text = decode(body).split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter((l) => l.length > 1).join("\n");
  return { title, text };
}

const locs = (xml) => [...xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?([^<\]]+?)(?:\]\]>)?\s*<\/loc>/gi)].map((m) => decode(m[1].trim()));

// Page addresses from the site's sitemap, main pages before blog posts.
async function listPages(website, language) {
  const origin = new URL(website).origin;
  const host = new URL(website).hostname.replace(/^www\./, "");
  const sameSite = (u) => { try { return new URL(u).hostname.replace(/^www\./, "") === host; } catch { return false; } };
  const otherLanguage = (u) => {
    const seg = new URL(u).pathname.split("/")[1] ?? "";
    return /^[a-z]{2}(-[a-z]{2})?$/i.test(seg) && seg.slice(0, 2).toLowerCase() !== language;
  };
  let maps = [];
  try {
    maps = [...(await get(`${origin}/robots.txt`)).text.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => m[1]);
  } catch { /* no robots.txt */ }
  if (!maps.length) maps = [`${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`];
  const pages = [];
  const seen = new Set();
  const rank = (u) => (/post|blog|news|tag|category|author/i.test(u) ? 1 : 0);
  const walk = async (url, depth) => {
    if (seen.has(url) || depth > 2 || !sameSite(url) || otherLanguage(url)) return;
    seen.add(url);
    let xml;
    try { xml = (await get(url)).text; } catch { return; }
    const found = locs(xml);
    if (/<sitemapindex/i.test(xml)) {
      for (const child of found.sort((a, b) => rank(a) - rank(b))) await walk(child, depth + 1);
    } else {
      for (const u of found) if (sameSite(u) && !otherLanguage(u) && !/\.(pdf|jpe?g|png|gif|webp|zip|mp4)(\?|$)/i.test(u)) pages.push({ url: u, blog: rank(url) });
    }
  };
  for (const m of maps) await walk(m, 0);

  if (!pages.length) {
    // No sitemap: fall back to the links on the home page.
    const home = await get(origin);
    for (const m of home.text.matchAll(/href=["']([^"'#]+)["']/gi)) {
      try {
        const u = new URL(m[1], origin).href.split("#")[0];
        if (sameSite(u) && !otherLanguage(u) && !/\.(pdf|jpe?g|png|gif|webp|css|js|ico|xml|zip)(\?|$)/i.test(u)) pages.push({ url: u, blog: 0 });
      } catch { /* not a link */ }
    }
    pages.unshift({ url: origin + "/", blog: 0 });
  }
  const unique = [...new Map(pages.map((p) => [p.url.replace(/\/$/, ""), p])).values()];
  return unique.sort((a, b) => a.blog - b.blog || a.url.length - b.url.length).slice(0, MAX_PAGES);
}

// Fetches the site and stores each page's text. Free.
export async function readSite(brand, language = "en", onProgress) {
  if (!brand.website) throw new Error("This brand has no website on file. Add one under Settings.");
  const list = await listPages(brand.website, language);
  const pages = [];
  for (let i = 0; i < list.length; i += 5) {
    const got = await Promise.all(list.slice(i, i + 5).map(async (p) => {
      try {
        const r = await get(p.url);
        if (!/html/i.test(r.type)) return null;
        const { title, text } = pageText(r.text);
        return text.length > 200 ? { url: p.url, title, text: text.slice(0, PAGE_CHARS) } : null;
      } catch { return null; }
    }));
    pages.push(...got.filter(Boolean));
    onProgress?.(Math.min(i + 5, list.length), list.length);
  }
  // Identical text under two addresses is one page.
  const distinct = [...new Map(pages.map((p) => [p.text.slice(0, 1500), p])).values()];
  await query(`DELETE FROM site_pages WHERE brand_id = $1`, [brand.id]);
  for (const p of distinct) {
    await query(`INSERT INTO site_pages (brand_id, url, title, text) VALUES ($1,$2,$3,$4)`, [brand.id, p.url, p.title, p.text]);
  }
  return { listed: list.length, read: distinct.length, chars: distinct.reduce((s, p) => s + p.text.length, 0) };
}

export async function distinctClaims(brandId) {
  const rows = await query(
    `SELECT x.claims, a.engine FROM answer_assessments x JOIN answers a ON a.id = x.answer_id
     JOIN runs r ON r.id = a.run_id JOIN reports rp ON rp.id = r.report_id WHERE rp.brand_id = $1`,
    [brandId],
  );
  const map = new Map();
  for (const r of rows) for (const c of r.claims ?? []) {
    const k = c.claim.trim().toLowerCase();
    const v = map.get(k) ?? { claim: c.claim.trim(), times: 0 };
    v.times++;
    map.set(k, v);
  }
  return [...map.values()].sort((a, b) => b.times - a.times);
}

async function sitePack(brandId) {
  const raw = await query(`SELECT url, title, text FROM site_pages WHERE brand_id = $1 ORDER BY id`, [brandId]);
  // Lines repeated across many pages are menus, banners and footers. Keep
  // each such line once (on the first page it appears) so more pages fit.
  const seenOn = new Map();
  for (const p of raw) for (const l of new Set(p.text.split("\n"))) seenOn.set(l, (seenOn.get(l) ?? 0) + 1);
  const limit = Math.max(4, Math.ceil(raw.length * 0.1));
  const used1 = new Set();
  const pages = raw.map((p) => ({
    ...p,
    text: p.text.split("\n").filter((l) => {
      if ((seenOn.get(l) ?? 0) < limit) return true;
      if (used1.has(l)) return false;
      used1.add(l);
      return true;
    }).join("\n"),
  })).filter((p) => p.text.length > 150);
  let used = 0;
  const kept = [];
  for (const p of pages) {
    if (used + p.text.length > SITE_CHARS) break;
    used += p.text.length;
    kept.push(p);
  }
  return { pages: kept, total: pages.length, text: kept.map((p) => `<page url="${p.url}" title="${p.title.replace(/"/g, "'")}">\n${p.text}\n</page>`).join("\n\n") };
}

export async function previewCheck(brandId) {
  const [claims, site] = await Promise.all([distinctClaims(brandId), sitePack(brandId)]);
  const calls = Math.ceil(claims.length / CHUNK) + 1;
  const siteTok = site.text.length / 4;
  const est =
    (siteTok / 1e6) * RATES.inputPerMTok * (RATES.cacheWrite + (calls - 1) * RATES.cacheRead) +
    ((claims.length * 110 + 9000) / 1e6) * RATES.outputPerMTok * 1.3;
  return { claims: claims.length, pages: site.pages.length, pagesStored: site.total, siteTokens: Math.round(siteTok), calls, est };
}

const str = { type: "string" };
const arr = (items) => ({ type: "array", items });
const obj = (properties) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const VERDICT_SCHEMA = obj({
  verdicts: arr(obj({ n: { type: "integer" }, verdict: { type: "string", enum: ["matches", "conflicts", "not_found"] }, url: str, quote: str, note: str })),
});
const FACTS_SCHEMA = obj({
  facts: arr(obj({ fact: str, url: str })),
  inconsistencies: arr(obj({ topic: str, statements: arr(obj({ says: str, url: str })) })),
});

const SYSTEM = (name) => `You are checking statements about a company, ${name}, against the text of its own website. The website pages follow in <page> tags, each with its address. Use only that text. Do not use anything else you know about the company.`;

const VERDICT_TASK = `Below is a numbered list of claims that AI assistants made about the company. For each one, decide what the website says:

- "matches": a page states this, or states something that plainly implies it. Give the page address in "url" and the website's own words (at most 25 words, copied exactly) in "quote".
- "conflicts": a page states something that cannot be true if the claim is true, for example a different number, place, date or capability. Give the address and the conflicting words in "quote", and say in "note" what differs.
- "not_found": the pages shown neither state it nor contradict it. Leave "url" and "quote" empty. This is not a judgement that the claim is false.

Be strict about numbers, places and dates: "more than 1,200" matches "over 1,200" but conflicts with "more than 2,400". If different pages of the website give different answers, use "conflicts" and say so in "note". Where a claim bundles several things and the website supports only some, use "not_found" unless a part is contradicted, and say in "note" which part is unsupported. Keep "note" to one short sentence, or empty when nothing needs saying. Return one verdict for every claim, using its number as "n".`;

const FACTS_TASK = `Do two things from the website text alone.

1. facts: write the facts sheet for this company: 30 to 60 single-sentence factual statements the website makes about the company itself that an AI assistant might repeat or get wrong. Cover locations, founding and history, ownership if stated, size and counts, capabilities and services, materials and limits (thickness, width, length, tolerances), products, industries served, certifications and tooling. Each statement must be specific, stand on its own, and carry the page address it came from. Where the website gives conflicting versions of something, leave it out here and report it below instead.

2. inconsistencies: every place where the website's own pages disagree with each other about a fact (different counts, dates, plant lists, capacities). For each, name the topic and list each version with its page address. Return an empty list if there are none.`;

async function call(client, name, site, task, schema) {
  const res = await client.messages
    .stream({
      model: checkModel(),
      max_tokens: 32000,
      thinking: { type: "adaptive" },
      output_config: { effort: "medium", format: { type: "json_schema", schema } },
      system: [
        { type: "text", text: SYSTEM(name) },
        { type: "text", text: site, cache_control: { type: "ephemeral" } },
      ],
      messages: [{ role: "user", content: task }],
    })
    .finalMessage();
  if (res.stop_reason === "refusal") throw new Error("The model declined this check.");
  if (res.stop_reason === "max_tokens") throw new Error("A check was cut off before it finished.");
  const u = res.usage;
  const cost =
    ((u.input_tokens ?? 0) / 1e6) * RATES.inputPerMTok +
    ((u.cache_creation_input_tokens ?? 0) / 1e6) * RATES.inputPerMTok * RATES.cacheWrite +
    ((u.cache_read_input_tokens ?? 0) / 1e6) * RATES.inputPerMTok * RATES.cacheRead +
    ((u.output_tokens ?? 0) / 1e6) * RATES.outputPerMTok;
  return { out: JSON.parse(res.content.filter((b) => b.type === "text").map((b) => b.text).join("")), cost };
}

// Sorts every claim against the stored website text and saves the result.
export async function checkClaims(brand, onProgress) {
  const [claims, site] = await Promise.all([distinctClaims(brand.id), sitePack(brand.id)]);
  if (!site.pages.length) throw new Error("No website pages are stored for this brand. Read the site first.");
  const client = new Anthropic();
  const urls = new Set(site.pages.map((p) => p.url));
  const okUrl = (u) => (urls.has(u) ? u : urls.has(`${u}/`) ? `${u}/` : urls.has(u.replace(/\/$/, "")) ? u.replace(/\/$/, "") : null);
  let cost = 0;
  const tally = { matches: 0, conflicts: 0, not_found: 0 };

  for (let i = 0; i < claims.length; i += CHUNK) {
    const chunk = claims.slice(i, i + CHUNK);
    const list = chunk.map((c, j) => `${j + 1}. ${c.claim}`).join("\n");
    const r = await call(client, brand.name, site.text, `${VERDICT_TASK}\n\n<claims>\n${list}\n</claims>`, VERDICT_SCHEMA);
    cost += r.cost;
    const byN = new Map(r.out.verdicts.map((v) => [v.n, v]));
    for (const [j, c] of chunk.entries()) {
      const v = byN.get(j + 1) ?? { verdict: "not_found", url: "", quote: "", note: "No verdict was returned for this claim." };
      // A match or conflict has to point at a page that was actually read.
      const url = v.verdict === "not_found" ? null : okUrl(v.url ?? "");
      const verdict = v.verdict !== "not_found" && !url ? "not_found" : v.verdict;
      tally[verdict]++;
      await query(
        `INSERT INTO claim_checks (brand_id, claim_key, claim, verdict, url, quote, note) VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (brand_id, claim_key) DO UPDATE SET claim = EXCLUDED.claim, verdict = EXCLUDED.verdict, url = EXCLUDED.url,
           quote = EXCLUDED.quote, note = EXCLUDED.note, checked_at = now()`,
        [brand.id, c.claim.toLowerCase(), c.claim, verdict, url, verdict === "not_found" ? null : v.quote || null,
          verdict !== v.verdict ? "The page given for this could not be confirmed, so it is listed as not found." : v.note || null],
      );
    }
    onProgress?.(Math.min(i + CHUNK, claims.length), claims.length);
  }

  const f = await call(client, brand.name, site.text, FACTS_TASK, FACTS_SCHEMA);
  cost += f.cost;
  const siteFacts = f.out.facts.map((x) => ({ fact: x.fact.trim(), url: okUrl(x.url ?? "") })).filter((x) => x.fact && x.url);
  const conflicts = f.out.inconsistencies
    .map((x) => ({ topic: x.topic, statements: x.statements.map((s) => ({ says: s.says, url: okUrl(s.url ?? "") })).filter((s) => s.url) }))
    .filter((x) => x.statements.length > 1);

  // Website facts replace earlier website facts; facts a person confirmed are kept.
  const b = await one(`SELECT profile FROM brands WHERE id = $1`, [brand.id]);
  const profile = b.profile ?? {};
  const wasFromSite = new Set((profile.website_facts ?? []).map((x) => x.fact.toLowerCase()));
  const confirmed = (profile.facts ?? []).filter((x) => !wasFromSite.has(x.toLowerCase()));
  const seen = new Set(confirmed.map((x) => x.toLowerCase()));
  const fresh = siteFacts.filter((x) => !seen.has(x.fact.toLowerCase()));
  const next = {
    ...profile,
    facts: [...confirmed, ...fresh.map((x) => x.fact)],
    website_facts: fresh,
    website_conflicts: conflicts,
    website_checked_at: new Date().toISOString(),
    edited_at: new Date().toISOString(),
  };
  await query(`UPDATE brands SET profile = $2::jsonb WHERE id = $1`, [brand.id, JSON.stringify(next)]);
  return { cost, tally, facts: fresh.length, confirmedKept: confirmed.length, conflicts: conflicts.length, pages: site.pages.length };
}

export async function loadChecks(brandId) {
  const rows = await query(`SELECT claim_key, verdict, url, quote, note FROM claim_checks WHERE brand_id = $1`, [brandId]);
  return new Map(rows.map((r) => [r.claim_key, r]));
}
