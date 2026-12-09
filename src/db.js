// One query interface over two backends: Neon when DATABASE_URL is set,
// otherwise a local file database (PGlite) so the tool runs with no setup.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
let backend;

async function connect() {
  if (backend) return backend;
  const url = process.env.DATABASE_URL;
  if (url) {
    const { neon } = await import("@neondatabase/serverless");
    const sql = neon(url);
    backend = { kind: "neon", query: (text, params = []) => sql.query(text, params) };
  } else {
    const { PGlite } = await import("@electric-sql/pglite");
    // Kept outside the project folder: OneDrive sync locks database files.
    const dir = process.env.LOCAL_DB_DIR || path.join(os.homedir(), ".ai-visibility", "pg");
    if (dir !== "memory://") fs.mkdirSync(path.dirname(dir), { recursive: true });
    const pg = new PGlite(dir);
    backend = {
      kind: "local",
      query: async (text, params = []) => (await pg.query(text, params)).rows,
      close: () => pg.close(),
    };
  }
  return backend;
}

export async function query(text, params = []) {
  return (await connect()).query(text, params);
}

export async function one(text, params = []) {
  return (await query(text, params))[0] ?? null;
}

export async function dbKind() {
  return (await connect()).kind;
}

export async function close() {
  if (backend?.close) await backend.close();
  backend = undefined;
}

export async function migrate() {
  const ddl = fs.readFileSync(path.join(here, "schema.sql"), "utf8");
  const statements = ddl
    .split(/;\s*\n/)
    .map((s) => s.replace(/^\s*--.*$/gm, "").trim())
    .filter(Boolean);
  for (const s of statements) await query(s);
  return statements.length;
}
