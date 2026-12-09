import { NextResponse } from "next/server";
import { one } from "../../../../../src/db.js";
import { saveSettings } from "../../../../../src/settings.js";

export const maxDuration = 120;

export async function POST(req, { params }) {
  const { slug } = await params;
  const to = (k, msg) => NextResponse.redirect(new URL(`/${slug}/settings?${k}=${encodeURIComponent(String(msg).slice(0, 300))}`, req.url), 303);
  const brand = await one(`SELECT * FROM brands WHERE slug = $1`, [slug]);
  if (!brand) return NextResponse.redirect(new URL("/", req.url), 303);
  try {
    return to("saved", await saveSettings(brand, await req.formData()));
  } catch (err) {
    return to("error", err?.message ?? err);
  }
}
