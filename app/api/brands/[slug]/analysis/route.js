import { NextResponse } from "next/server";
import { query, one, migrate } from "../../../../../src/db.js";
import { analyze } from "../../../../../src/strategy.js";

// Writing an analysis is one long model call.
export const maxDuration = 300;

export async function POST(req, { params }) {
  const { slug } = await params;
  const form = await req.formData();
  const reportSlug = (form.get("report") ?? "").toString();
  const runId = Number(form.get("run")) || 0;
  const back = (extra = "") =>
    NextResponse.redirect(new URL(`/${slug}/strategy?report=${encodeURIComponent(reportSlug)}&run=${runId}${extra}`, req.url), 303);

  const brand = await one(`SELECT * FROM brands WHERE slug = $1`, [slug]);
  if (!brand) return NextResponse.redirect(new URL("/", req.url), 303);
  const report = await one(`SELECT * FROM reports WHERE brand_id = $1 AND slug = $2`, [brand.id, reportSlug]);
  const run = report && (await one(`SELECT * FROM runs WHERE id = $1 AND report_id = $2`, [runId, report.id]));
  if (!run) return back(`&error=${encodeURIComponent("That run was not found.")}`);
  try {
    await migrate();
    const entities = await query(`SELECT * FROM entities WHERE brand_id = $1 ORDER BY is_self DESC, id`, [brand.id]);
    await analyze({ brand, report, run, entities });
    return back();
  } catch (err) {
    return back(`&error=${encodeURIComponent(String(err?.message ?? err).slice(0, 300))}`);
  }
}
