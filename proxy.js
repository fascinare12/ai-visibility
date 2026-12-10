import { NextResponse } from "next/server";
import { COOKIE, VIEW_COOKIE, VIEW_TABS, authConfigured, sessionOk, readView } from "./lib/auth.js";

// Every page needs a signed-in session. Without a password configured the
// site stays open only in local development; a deployed site locks itself.
export function proxy(req) {
  const { pathname } = req.nextUrl;
  if (pathname === "/login" || pathname === "/api/login") return NextResponse.next();
  if (!authConfigured() && process.env.NODE_ENV !== "production") return NextResponse.next();
  // A share link signs the visitor in as a viewer; the link itself is checked there.
  if (pathname.startsWith("/share/")) return NextResponse.next();
  if (sessionOk(req.cookies.get(COOKIE)?.value)) return NextResponse.next();

  // A viewer may read one brand's report pages and nothing else: no settings,
  // no business figures, no other brand, and nothing that changes data.
  const view = readView(req.cookies.get(VIEW_COOKIE)?.value);
  if (view) {
    const [, slug, tab, extra] = pathname.split("/");
    const reading = req.method === "GET" || req.method === "HEAD";
    if (reading && slug === view.slug && !extra && (!tab || VIEW_TABS.includes(tab))) return NextResponse.next();
    if (reading && !pathname.startsWith("/api/")) return NextResponse.redirect(new URL(`/${view.slug}`, req.url));
    return new NextResponse("View-only access", { status: 403 });
  }
  return NextResponse.redirect(new URL("/login", req.url));
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg).*)"] };
