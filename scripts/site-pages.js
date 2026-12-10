// Lists the stored website pages for a brand, in the order they are used. Read-only and free.
// Usage: node scripts/site-pages.js <brand-slug>
import dotenv from "dotenv";
dotenv.config({ path: [".env.local", ".env"], quiet: true });
const { query, close } = await import("../src/db.js");
const rows = await query(`SELECT p.url, length(p.text) AS chars FROM site_pages p JOIN brands b ON b.id = p.brand_id WHERE b.slug = $1 ORDER BY p.id`, [process.argv[2]]);
rows.forEach((r, i) => console.log(String(i + 1).padStart(3), String(r.chars).padStart(5), r.url));
await close();
