import { NextResponse } from "next/server";
import { one } from "../../../src/db.js";
import { VIEW_COOKIE, authConfigured, viewToken } from "../../../lib/auth.js";

// Opening a live share link signs the visitor in as a viewer of one brand.
export async function GET(req, { params }) {
  const { token } = await params;
  const link = authConfigured()
    ? await one(
        `SELECT l.id, b.slug FROM share_links l JOIN brands b ON b.id = l.brand_id WHERE l.token = $1 AND l.revoked_at IS NULL`,
        [token],
      )
    : null;
  if (!link) return new NextResponse("This link is not active. Ask the person who sent it for a new one.", { status: 404 });
  const res = NextResponse.redirect(new URL(`/${link.slug}`, req.url), 303);
  res.headers.set("Referrer-Policy", "no-referrer");
  res.cookies.set(VIEW_COOKIE, viewToken(link.id, link.slug), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  return res;
}
