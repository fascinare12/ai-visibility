import fs from "node:fs";
import { query, one } from "./db.js";

// Loads a brand profile file into the database. Safe to re-run: existing
// prompts are left untouched (their text never changes), new ones are added,
// and prompts removed from the file are retired, not deleted.
export async function importBrand(file) {
  return saveBrand(JSON.parse(fs.readFileSync(file, "utf8")));
}

export async function saveBrand(b) {
  const { reports = [], competitors = [], self = {}, slug, name, website, ...profile } = b;

  const brand = await one(
    `INSERT INTO brands (slug, name, website, profile) VALUES ($1,$2,$3,$4::jsonb)
     ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name, website = EXCLUDED.website, profile = EXCLUDED.profile
     RETURNING id`,
    [slug, name, website ?? null, JSON.stringify(profile)],
  );

  const entities = [{ name, ...self, isSelf: true }, ...competitors.map((c) => ({ ...c, isSelf: false }))];
  for (const e of entities) {
    await query(
      `INSERT INTO entities (brand_id, name, aliases, domains, is_self) VALUES ($1,$2,$3::jsonb,$4::jsonb,$5)
       ON CONFLICT (brand_id, name) DO UPDATE SET aliases = EXCLUDED.aliases, domains = EXCLUDED.domains, is_self = EXCLUDED.is_self`,
      [brand.id, e.name, JSON.stringify(e.aliases ?? []), JSON.stringify(e.domains ?? []), e.isSelf],
    );
  }

  const stats = { entities: entities.length, reports: 0, topics: 0, added: 0, retired: 0 };
  for (const r of reports) {
    const report = await one(
      `INSERT INTO reports (brand_id, slug, name, question, country, language) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (brand_id, slug) DO UPDATE SET name = EXCLUDED.name, question = EXCLUDED.question,
         country = EXCLUDED.country, language = EXCLUDED.language
       RETURNING id`,
      [brand.id, r.slug, r.name, r.question ?? null, r.country ?? "US", r.language ?? "en"],
    );
    stats.reports++;
    const keep = [];
    for (const [i, t] of (r.topics ?? []).entries()) {
      const topic = await one(
        `INSERT INTO topics (report_id, name, position) VALUES ($1,$2,$3)
         ON CONFLICT (report_id, name) DO UPDATE SET position = EXCLUDED.position RETURNING id`,
        [report.id, t.name, i],
      );
      stats.topics++;
      for (const p of t.prompts ?? []) {
        const existing = await one(`SELECT id FROM prompts WHERE topic_id = $1 AND text = $2`, [topic.id, p.text]);
        if (existing) {
          await query(`UPDATE prompts SET tier = $2, kind = $3, active = true WHERE id = $1`, [
            existing.id,
            p.tier ?? 3,
            p.kind ?? "neutral",
          ]);
          keep.push(existing.id);
        } else {
          const row = await one(
            `INSERT INTO prompts (topic_id, text, kind, tier) VALUES ($1,$2,$3,$4) RETURNING id`,
            [topic.id, p.text, p.kind ?? "neutral", p.tier ?? 3],
          );
          keep.push(row.id);
          stats.added++;
        }
      }
    }
    const active = await query(
      `SELECT p.id FROM prompts p JOIN topics t ON t.id = p.topic_id WHERE t.report_id = $1 AND p.active`,
      [report.id],
    );
    for (const { id } of active) {
      if (!keep.includes(id)) {
        await query(`UPDATE prompts SET active = false WHERE id = $1`, [id]);
        stats.retired++;
      }
    }
  }
  return { slug, ...stats };
}

export async function getReport(brandSlug, reportSlug) {
  const brand = await one(`SELECT * FROM brands WHERE slug = $1`, [brandSlug]);
  if (!brand) throw new Error(`No brand "${brandSlug}". Import it first: npm run cli -- brand:import brands/<file>.json`);
  const reports = await query(`SELECT * FROM reports WHERE brand_id = $1 ORDER BY id`, [brand.id]);
  const report = reportSlug ? reports.find((r) => r.slug === reportSlug) : reports[0];
  if (!report) throw new Error(`No report "${reportSlug ?? "(first)"}" for ${brandSlug}. Available: ${reports.map((r) => r.slug).join(", ")}`);
  const entities = await query(`SELECT * FROM entities WHERE brand_id = $1 ORDER BY is_self DESC, id`, [brand.id]);
  return { brand, report, entities };
}
