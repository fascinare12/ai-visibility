import { NextResponse } from "next/server";
import { one } from "../../../../../src/db.js";
import { addFacts } from "../../../../../src/settings.js";

// Adds the claims ticked on the Accuracy tab to the verified-facts sheet.
export async function POST(req, { params }) {
  const { slug } = await params;
  const form = await req.formData();
  const back = (form.get("back") ?? "").toString();
  const q = back.startsWith("?") ? `${back}&` : "?";
  const brand = await one(`SELECT * FROM brands WHERE slug = $1`, [slug]);
  if (!brand) return NextResponse.redirect(new URL("/", req.url), 303);
  const n = await addFacts(brand, form.getAll("fact"));
  return NextResponse.redirect(new URL(`/${slug}/accuracy${q}added=${n}`, req.url), 303);
}
