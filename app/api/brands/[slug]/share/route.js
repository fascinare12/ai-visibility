import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { one, query } from "../../../../../src/db.js";

// Creates a view-only link for a brand, or turns one off. Owner only: the
// sign-in gate refuses anything a viewer posts.
export async function POST(req, { params }) {
  const { slug } = await params;
  const form = await req.formData();
  const brand = await one(`SELECT id FROM brands WHERE slug = $1`, [slug]);
  if (!brand) return NextResponse.redirect(new URL("/", req.url), 303);
  const revoke = Number(form.get("revoke"));
  if (revoke) {
    await query(`UPDATE share_links SET revoked_at = now() WHERE id = $1 AND brand_id = $2 AND revoked_at IS NULL`, [revoke, brand.id]);
  } else {
    const label = (form.get("label") ?? "").toString().trim().slice(0, 80);
    if (label) {
      await query(`INSERT INTO share_links (brand_id, token, label) VALUES ($1,$2,$3)`, [brand.id, crypto.randomBytes(24).toString("base64url"), label]);
    }
  }
  return NextResponse.redirect(new URL(`/${slug}/settings#share`, req.url), 303);
}
