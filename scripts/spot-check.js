// Shows the text around each mention of a name in an engine's answers. Read-only and free.
// Usage: node scripts/spot-check.js <run id> <engine> <name pattern>
import dotenv from "dotenv";
dotenv.config({ path: [".env.local", ".env"], quiet: true });
const { query, close } = await import("../src/db.js");
const [run, engine, pat] = process.argv.slice(2);
const re = new RegExp(pat, "i");
const rows = await query(`SELECT a.id, a.text, p.kind, p.text AS prompt FROM answers a JOIN prompts p ON p.id = a.prompt_id WHERE a.run_id = $1 AND a.engine = $2 AND a.status = 'ok' ORDER BY a.id`, [Number(run), engine]);
for (const r of rows) {
  const m = re.exec(r.text);
  const snip = m ? r.text.slice(Math.max(0, m.index - 70), m.index + 110).replace(/\s+/g, " ") : "— not named —";
  console.log(`#${r.id} [${r.kind}] ${r.prompt.slice(0, 55)}\n     ${snip}`);
}
await close();
