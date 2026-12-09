// Prints every assessed claim about a brand, for review. Read-only and free.
// Usage: node scripts/list-claims.js <brand-slug>
import dotenv from "dotenv";
dotenv.config({ path: [".env.local", ".env"], quiet: true });
const { query, close } = await import("../src/db.js");

const slug = process.argv[2];
if (!slug) throw new Error("Usage: node scripts/list-claims.js <brand-slug>");
const rows = await query(
  `SELECT x.sentiment, x.claims, a.engine, a.id FROM answer_assessments x
   JOIN answers a ON a.id = x.answer_id JOIN runs r ON r.id = a.run_id
   JOIN reports rp ON rp.id = r.report_id JOIN brands b ON b.id = rp.brand_id
   WHERE b.slug = $1 ORDER BY a.id`,
  [slug],
);
const tally = {};
for (const r of rows) tally[`${r.engine} ${r.sentiment}`] = (tally[`${r.engine} ${r.sentiment}`] ?? 0) + 1;
console.log(tally);
for (const r of rows) for (const c of r.claims) console.log(`${r.engine}#${r.id} [${c.verdict}] ${c.claim}`);
await close();
