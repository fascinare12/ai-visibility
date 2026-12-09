import { NextResponse } from "next/server";
import { one, migrate } from "../../../../../src/db.js";
import { importOutcomes, saveMapping } from "../../../../../src/outcomes.js";

export const maxDuration = 120;

export async function POST(req, { params }) {
  const { slug } = await params;
  const to = (k, msg) => NextResponse.redirect(new URL(`/${slug}/business?${k}=${encodeURIComponent(String(msg).slice(0, 300))}`, req.url), 303);
  const brand = await one(`SELECT * FROM brands WHERE slug = $1`, [slug]);
  if (!brand) return NextResponse.redirect(new URL("/", req.url), 303);
  const form = await req.formData();
  try {
    await migrate();
    if (form.get("mode") === "map") {
      return to("saved", `Saved. ${await saveMapping(brand.id, form)} label(s) remapped.`);
    }
    const source = (form.get("source") ?? "").toString().trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-") || "csv";
    const res = await importOutcomes({ brandId: brand.id, source, csv: (form.get("csv") ?? "").toString() });
    return to("saved", `Loaded ${res.saved} rows from ${source} (${res.metrics.join(", ")}).`);
  } catch (err) {
    return to("error", err?.message ?? err);
  }
}
