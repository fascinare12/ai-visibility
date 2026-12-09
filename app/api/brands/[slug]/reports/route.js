import { NextResponse } from "next/server";
import { one } from "../../../../../src/db.js";
import { addReport } from "../../../../../src/settings.js";

export async function POST(req, { params }) {
  const { slug } = await params;
  const brand = await one(`SELECT * FROM brands WHERE slug = $1`, [slug]);
  if (!brand) return NextResponse.redirect(new URL("/", req.url), 303);
  const enc = (m) => encodeURIComponent(String(m).slice(0, 300));
  try {
    const r = await addReport(brand, await req.formData());
    return NextResponse.redirect(new URL(`/${slug}/settings?report=${r.slug}&saved=${enc(r.message)}`, req.url), 303);
  } catch (err) {
    return NextResponse.redirect(new URL(`/${slug}/settings?error=${enc(err?.message ?? err)}`, req.url), 303);
  }
}
