import { NextResponse } from "next/server";
import { one } from "../../../../../src/db.js";
import { listActions, saveActions, actionsCsv } from "../../../../../src/strategy.js";

async function find(slug, reportSlug) {
  const brand = await one(`SELECT * FROM brands WHERE slug = $1`, [slug]);
  if (!brand) return {};
  const report = reportSlug
    ? await one(`SELECT * FROM reports WHERE brand_id = $1 AND slug = $2`, [brand.id, reportSlug])
    : await one(`SELECT * FROM reports WHERE brand_id = $1 ORDER BY id LIMIT 1`, [brand.id]);
  return { brand, report };
}

// The action list as a spreadsheet file.
export async function GET(req, { params }) {
  const { slug } = await params;
  const { report } = await find(slug, new URL(req.url).searchParams.get("report"));
  if (!report) return new NextResponse("Not found", { status: 404 });
  const day = new Date().toISOString().slice(0, 10);
  return new NextResponse(actionsCsv(await listActions(report.id)), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${slug}-actions-${day}.csv"`,
    },
  });
}

export async function POST(req, { params }) {
  const { slug } = await params;
  const form = await req.formData();
  const reportSlug = (form.get("report") ?? "").toString();
  const { brand, report } = await find(slug, reportSlug);
  if (!report) return NextResponse.redirect(new URL("/", req.url), 303);
  const msg = await saveActions(brand, report, form);
  return NextResponse.redirect(new URL(`/${slug}/actions?report=${encodeURIComponent(report.slug)}&saved=${encodeURIComponent(msg)}`, req.url), 303);
}
