import { NextResponse } from "next/server";
import { one } from "../../../../../src/db.js";
import { savePrompts } from "../../../../../src/settings.js";

export async function POST(req, { params }) {
  const { slug } = await params;
  const form = await req.formData();
  const reportSlug = (form.get("report") ?? "").toString();
  const to = (k, msg) =>
    NextResponse.redirect(new URL(`/${slug}/settings?report=${encodeURIComponent(reportSlug)}&${k}=${encodeURIComponent(String(msg).slice(0, 300))}`, req.url), 303);
  const brand = await one(`SELECT * FROM brands WHERE slug = $1`, [slug]);
  if (!brand) return NextResponse.redirect(new URL("/", req.url), 303);
  const report = await one(`SELECT * FROM reports WHERE brand_id = $1 AND slug = $2`, [brand.id, reportSlug]);
  if (!report) return to("error", "That report was not found.");
  try {
    return to("saved", await savePrompts(brand, report, form));
  } catch (err) {
    return to("error", err?.message ?? err);
  }
}
