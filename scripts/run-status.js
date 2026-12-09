// Prints answer counts, failures and cost per engine for a run. Read-only and free.
// Usage: node scripts/run-status.js <run id>
import dotenv from "dotenv";
dotenv.config({ path: [".env.local", ".env"], quiet: true });
const { query, close } = await import("../src/db.js");
const id = Number(process.argv[2]);
console.table(await query(`SELECT engine, status, count(*)::int AS n, round(sum(cost_usd)::numeric, 2) AS cost FROM answers WHERE run_id = $1 GROUP BY 1,2 ORDER BY 1,2`, [id]));
for (const r of await query(`SELECT engine, left(error, 260) AS error, count(*)::int AS n FROM answers WHERE run_id = $1 AND status <> 'ok' GROUP BY 1,2`, [id])) console.log(r.engine, r.n, r.error);
await close();
