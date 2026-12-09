// Rebuilds mentions for a brand with the dashboard's fast re-scoring. Free.
// Usage: node scripts/rescore-check.js <brand-slug>
import dotenv from "dotenv";
dotenv.config({ path: [".env.local", ".env"], quiet: true });
const { one, close } = await import("../src/db.js");
const { rescoreMentions } = await import("../src/settings.js");
const b = await one(`SELECT id FROM brands WHERE slug = $1`, [process.argv[2]]);
const t = Date.now();
console.log(`re-scored ${await rescoreMentions(b.id)} answers in ${((Date.now() - t) / 1000).toFixed(1)}s`);
await close();
