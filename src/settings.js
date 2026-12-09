// Editing a brand's saved preferences from the dashboard: names, websites,
// competitors, verified facts and prompts. The database is the source of
// truth; exportBrand() writes it back out as a brand profile file.
import { query, one } from "./db.js";
import { domainOf, findMentions, aliasRegex } from "./analyze.js";

const lines = (v) => [...new Set(String(v ?? "").split(/[\n,]/).map((s) => s.trim()).filter(Boolean))];
const factLines = (v) => [...new Set(String(v ?? "").split(/\n/).map((s) => s.trim()).filter(Boolean))];
const domains = (v) => [...new Set(lines(v).map((d) => domainOf(/^https?:/i.test(d) ? d : `https://${d}`)).filter(Boolean))];
const text = (form, k) => (form.get(k) ?? "").toString().trim();

async function touch(brandId, patch = {}) {
  const b = await one(`SELECT profile FROM brands WHERE id = $1`, [brandId]);
  const profile = { ...(b.profile ?? {}), ...patch, edited_at: new Date().toISOString() };
  await query(`UPDATE brands SET profile = $2::jsonb WHERE id = $1`, [brandId, JSON.stringify(profile)]);
}

// Mentions are derived from stored answer text, so after names change they
// are rebuilt for every stored answer. Free: no engine is called.
export async function rescoreMentions(brandId) {
  const entities = await query(`SELECT * FROM entities WHERE brand_id = $1`, [brandId]);
  const answers = await query(
    `SELECT a.id, a.text FROM answers a JOIN runs r ON r.id = a.run_id JOIN reports rp ON rp.id = r.report_id
     WHERE rp.brand_id = $1 AND a.status = 'ok'`,
    [brandId],
  );
  const rows = [];
  for (const a of answers) for (const m of findMentions(a.text ?? "", entities)) rows.push([a.id, m.entityId, m.count, m.firstPos]);
  await query(
    `DELETE FROM answer_mentions WHERE answer_id IN (
       SELECT a.id FROM answers a JOIN runs r ON r.id = a.run_id JOIN reports rp ON rp.id = r.report_id WHERE rp.brand_id = $1)`,
    [brandId],
  );
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    const values = chunk.map((_, j) => `($${j * 4 + 1},$${j * 4 + 2},$${j * 4 + 3},$${j * 4 + 4})`).join(",");
    await query(`INSERT INTO answer_mentions (answer_id, entity_id, count, first_pos) VALUES ${values}`, chunk.flat());
  }
  return answers.length;
}

// Brand details, competitors and facts. Returns what changed, in plain words.
export async function saveSettings(brand, form) {
  const entities = await query(`SELECT * FROM entities WHERE brand_id = $1 ORDER BY is_self DESC, id`, [brand.id]);
  const self = entities.find((e) => e.is_self);
  const name = text(form, "name") || brand.name;
  const taken = new Set();
  const claim = (n) => {
    const k = n.toLowerCase();
    if (taken.has(k)) throw new Error(`"${n}" is listed twice. Each tracked brand needs its own name.`);
    taken.add(k);
  };
  claim(name);

  const updates = [];
  const removals = [];
  for (const e of entities.filter((x) => !x.is_self)) {
    if (form.get(`comp_remove_${e.id}`)) { removals.push(e); continue; }
    const n = text(form, `comp_name_${e.id}`) || e.name;
    claim(n);
    updates.push({ id: e.id, name: n, aliases: lines(text(form, `comp_aliases_${e.id}`)), domains: domains(text(form, `comp_domains_${e.id}`)) });
  }
  const additions = [];
  for (let i = 0; i < 3; i++) {
    const n = text(form, `new_comp_name_${i}`);
    if (!n) continue;
    claim(n);
    additions.push({ name: n, aliases: lines(text(form, `new_comp_aliases_${i}`)), domains: domains(text(form, `new_comp_domains_${i}`)) });
  }

  await query(`UPDATE brands SET name = $2, website = $3 WHERE id = $1`, [brand.id, name, text(form, "website") || null]);
  // Free the names first so two competitors can swap names without a clash.
  for (const e of removals) await query(`DELETE FROM entities WHERE id = $1`, [e.id]);
  for (const u of updates) await query(`UPDATE entities SET name = $2 WHERE id = $1`, [u.id, `__tmp_${u.id}`]);
  await query(`UPDATE entities SET name = $2, aliases = $3::jsonb, domains = $4::jsonb WHERE id = $1`, [
    self.id, name, JSON.stringify(lines(text(form, "aliases")).filter((a) => a.toLowerCase() !== name.toLowerCase())), JSON.stringify(domains(text(form, "domains"))),
  ]);
  for (const u of updates) {
    await query(`UPDATE entities SET name = $2, aliases = $3::jsonb, domains = $4::jsonb WHERE id = $1`, [
      u.id, u.name, JSON.stringify(u.aliases), JSON.stringify(u.domains),
    ]);
  }
  for (const a of additions) {
    await query(`INSERT INTO entities (brand_id, name, aliases, domains, is_self) VALUES ($1,$2,$3::jsonb,$4::jsonb,false)`, [
      brand.id, a.name, JSON.stringify(a.aliases), JSON.stringify(a.domains),
    ]);
  }
  await touch(brand.id, { facts: factLines(text(form, "facts")) });
  const rescored = await rescoreMentions(brand.id);
  return `Saved. ${removals.length} competitor(s) removed, ${additions.length} added. ${rescored} stored answers re-scored against the new names (free).`;
}

// Prompt wording never changes. A prompt can be retired, brought back, moved
// between run sizes, or a new one added.
export async function savePrompts(brand, report, form) {
  const prompts = await query(
    `SELECT p.id, p.tier, p.active FROM prompts p JOIN topics t ON t.id = p.topic_id WHERE t.report_id = $1`,
    [report.id],
  );
  let changed = 0;
  for (const p of prompts) {
    if (!form.has(`seen_${p.id}`)) continue;
    const tier = [1, 2, 3].includes(Number(text(form, `tier_${p.id}`))) ? Number(text(form, `tier_${p.id}`)) : p.tier;
    const active = Boolean(form.get(`active_${p.id}`));
    if (tier !== p.tier || active !== p.active) {
      await query(`UPDATE prompts SET tier = $2, active = $3 WHERE id = $1`, [p.id, tier, active]);
      changed++;
    }
  }

  let added = 0;
  const newText = text(form, "new_text").replace(/\s+/g, " ");
  if (newText) {
    const kind = text(form, "new_kind") === "branded" ? "branded" : "neutral";
    const tier = [1, 2, 3].includes(Number(text(form, "new_tier"))) ? Number(text(form, "new_tier")) : 2;
    const self = await one(`SELECT * FROM entities WHERE brand_id = $1 AND is_self`, [brand.id]);
    const named = [self.name, ...(self.aliases ?? [])].some((a) => aliasRegex(a).test(newText));
    if (kind === "neutral" && named) throw new Error("A neutral prompt must not name the brand. Reword it, or mark it as branded.");
    if (kind === "branded" && !named) throw new Error("A branded prompt has to name the brand.");

    let topicId = Number(text(form, "new_topic")) || 0;
    if (!topicId) {
      const topicName = text(form, "new_topic_name");
      if (!topicName) throw new Error("Pick a topic for the new prompt, or name a new topic.");
      const pos = await one(`SELECT coalesce(max(position), -1) + 1 AS n FROM topics WHERE report_id = $1`, [report.id]);
      const t = await one(
        `INSERT INTO topics (report_id, name, position) VALUES ($1,$2,$3)
         ON CONFLICT (report_id, name) DO UPDATE SET position = topics.position RETURNING id`,
        [report.id, topicName, pos.n],
      );
      topicId = t.id;
    } else {
      const ok = await one(`SELECT 1 AS x FROM topics WHERE id = $1 AND report_id = $2`, [topicId, report.id]);
      if (!ok) throw new Error("That topic does not belong to this report.");
    }
    const dup = await one(`SELECT id FROM prompts WHERE topic_id = $1 AND text = $2`, [topicId, newText]);
    if (dup) throw new Error("That exact prompt already exists in this topic.");
    await query(`INSERT INTO prompts (topic_id, text, kind, tier) VALUES ($1,$2,$3,$4)`, [topicId, newText, kind, tier]);
    added = 1;
  }
  if (changed || added) await touch(brand.id);
  return `Saved. ${changed} prompt(s) changed, ${added} added.`;
}

// A new report plan: one question, one market. Optionally starts with a copy
// of another report's active prompts.
export async function addReport(brand, form) {
  const name = text(form, "name");
  if (!name) throw new Error("Give the report a name.");
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "report";
  if (await one(`SELECT 1 AS x FROM reports WHERE brand_id = $1 AND slug = $2`, [brand.id, slug])) {
    throw new Error("A report with that name already exists for this brand.");
  }
  const country = (text(form, "country") || "US").toUpperCase().slice(0, 2);
  const language = (text(form, "language") || "en").toLowerCase().slice(0, 2);
  const report = await one(
    `INSERT INTO reports (brand_id, slug, name, question, country, language) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
    [brand.id, slug, name, text(form, "question") || null, country, language],
  );
  let copied = 0;
  const from = text(form, "copy_from");
  if (from) {
    const src = await one(`SELECT id FROM reports WHERE brand_id = $1 AND slug = $2`, [brand.id, from]);
    if (src) {
      for (const t of await query(`SELECT * FROM topics WHERE report_id = $1 ORDER BY position, id`, [src.id])) {
        const prompts = await query(`SELECT text, kind, tier FROM prompts WHERE topic_id = $1 AND active ORDER BY id`, [t.id]);
        if (!prompts.length) continue;
        const nt = await one(`INSERT INTO topics (report_id, name, position) VALUES ($1,$2,$3) RETURNING id`, [report.id, t.name, t.position]);
        for (const p of prompts) {
          await query(`INSERT INTO prompts (topic_id, text, kind, tier) VALUES ($1,$2,$3,$4)`, [nt.id, p.text, p.kind, p.tier]);
          copied++;
        }
      }
    }
  }
  await touch(brand.id);
  return { slug, message: `Report plan "${name}" added${copied ? ` with ${copied} prompts copied` : ". It has no prompts yet; add them below"}.` };
}

// Adds confirmed statements to the verified-facts sheet.
export async function addFacts(brand, statements) {
  const current = brand.profile?.facts ?? [];
  const seen = new Set(current.map((f) => f.toLowerCase()));
  const fresh = [];
  for (const s of statements.map((x) => String(x).trim()).filter(Boolean)) {
    if (!seen.has(s.toLowerCase())) { seen.add(s.toLowerCase()); fresh.push(s); }
  }
  if (fresh.length) await touch(brand.id, { facts: [...current, ...fresh] });
  return fresh.length;
}

// The brand as a profile file, in the shape brand:import reads.
export async function exportBrand(slug) {
  const brand = await one(`SELECT * FROM brands WHERE slug = $1`, [slug]);
  if (!brand) throw new Error(`No brand "${slug}"`);
  const entities = await query(`SELECT * FROM entities WHERE brand_id = $1 ORDER BY is_self DESC, id`, [brand.id]);
  const self = entities.find((e) => e.is_self);
  const reports = [];
  for (const r of await query(`SELECT * FROM reports WHERE brand_id = $1 ORDER BY id`, [brand.id])) {
    const topics = [];
    for (const t of await query(`SELECT * FROM topics WHERE report_id = $1 ORDER BY position, id`, [r.id])) {
      const prompts = await query(`SELECT text, kind, tier FROM prompts WHERE topic_id = $1 AND active ORDER BY id`, [t.id]);
      if (prompts.length) topics.push({ name: t.name, prompts });
    }
    reports.push({ slug: r.slug, name: r.name, question: r.question, country: r.country, language: r.language, topics });
  }
  return {
    slug: brand.slug,
    name: brand.name,
    website: brand.website,
    ...(brand.profile ?? {}),
    self: { aliases: self?.aliases ?? [], domains: self?.domains ?? [] },
    competitors: entities.filter((e) => !e.is_self).map((e) => ({ name: e.name, aliases: e.aliases, domains: e.domains })),
    reports,
  };
}
