// One-off: copies everything in the local file database into the hosted
// (Neon) database named by DATABASE_URL. Refuses to run if the hosted
// database already holds brands, so it can never overwrite hosted data.
import dotenv from "dotenv";
import os from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { neon } from "@neondatabase/serverless";

dotenv.config({ path: [".env.local", ".env"], quiet: true });
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");

const { migrate, close } = await import("../src/db.js");
await migrate();
await close();

const sql = neon(url);
const local = new PGlite(process.env.LOCAL_DB_DIR || path.join(os.homedir(), ".ai-visibility", "pg"));
const TABLES = ["brands", "entities", "reports", "topics", "prompts", "runs", "answers", "answer_sources", "answer_mentions", "answer_assessments"];

const existing = await sql.query(`SELECT count(*)::int AS n FROM brands`);
if (existing[0].n > 0) throw new Error("Hosted database already has data; nothing copied.");

for (const table of TABLES) {
  const { rows, fields } = await local.query(`SELECT * FROM ${table} ORDER BY id`);
  const columns = await local.query(`SELECT column_name, data_type FROM information_schema.columns WHERE table_name = $1`, [table]);
  const types = Object.fromEntries(columns.rows.map((c) => [c.column_name, c.data_type]));
  const cols = fields.map((f) => f.name);
  const CHUNK = table === "answers" ? 1 : 100;
  for (let i = 0; i < rows.length; i += CHUNK) {
    const params = [];
    const tuples = rows.slice(i, i + CHUNK).map((row) => {
      const marks = cols.map((c) => {
        const json = types[c] === "jsonb";
        params.push(json ? JSON.stringify(row[c]) : row[c]);
        return `$${params.length}${json ? "::jsonb" : ""}`;
      });
      return `(${marks.join(",")})`;
    });
    await sql.query(`INSERT INTO ${table} (${cols.join(",")}) VALUES ${tuples.join(",")}`, params);
  }
  await sql.query(`SELECT setval(pg_get_serial_sequence('${table}', 'id'), GREATEST((SELECT max(id) FROM ${table}), 1))`);
  const check = await sql.query(`SELECT count(*)::int AS n FROM ${table}`);
  const verdict = rows.length === check[0].n ? "ok" : "MISMATCH";
  console.log(`${table.padEnd(16)} local ${String(rows.length).padStart(5)}  hosted ${String(check[0].n).padStart(5)}  ${verdict}`);
}
await local.close();
