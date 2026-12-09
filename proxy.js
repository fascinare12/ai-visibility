import { NextResponse } from "next/server";
import { COOKIE, authConfigured, sessionOk } from "./lib/auth.js";

// Every page needs a signed-in session. Without a password configured the
// site stays open only in local development; a deployed site locks itself.
export function proxy(req) {
  const { pathname } = req.nextUrl;
  if (pathname === "/login" || pathname === "/api/login") return NextResponse.next();
  if (!authConfigured() && process.env.NODE_ENV !== "production") return NextResponse.next();
  if (sessionOk(req.cookies.get(COOKIE)?.value)) return NextResponse.next();
  return NextResponse.redirect(new URL("/login", req.url));
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg).*)"] };
