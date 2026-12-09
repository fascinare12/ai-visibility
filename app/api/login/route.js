import { NextResponse } from "next/server";
import { COOKIE, passwordOk, sessionToken } from "../../../lib/auth.js";

export async function POST(req) {
  const form = await req.formData();
  if (!passwordOk(form.get("password"))) {
    return NextResponse.redirect(new URL("/login?error=1", req.url), 303);
  }
  const res = NextResponse.redirect(new URL("/", req.url), 303);
  res.cookies.set(COOKIE, sessionToken(), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  return res;
}
