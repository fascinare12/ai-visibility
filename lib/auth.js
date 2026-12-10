import crypto from "node:crypto";

export const COOKIE = "aiv_session";

export function authConfigured() {
  return Boolean(process.env.DASHBOARD_PASSWORD && process.env.SESSION_SECRET);
}

function equal(a, b) {
  const x = crypto.createHash("sha256").update(String(a)).digest();
  const y = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}

export function sessionToken() {
  return crypto.createHmac("sha256", process.env.SESSION_SECRET).update("dashboard-v1").digest("hex");
}

export function passwordOk(password) {
  return authConfigured() && equal(password ?? "", process.env.DASHBOARD_PASSWORD);
}

export function sessionOk(cookieValue) {
  return authConfigured() && Boolean(cookieValue) && equal(cookieValue, sessionToken());
}

// View-only access to one brand, granted by a share link. The cookie names the
// link and the brand and is signed, so it cannot be edited to reach another
// brand. Whether the link is still live is checked against the database when
// a page loads.
export const VIEW_COOKIE = "aiv_view";
export const VIEW_TABS = ["topics", "sources", "accuracy", "trends", "strategy", "actions"];

function viewSig(linkId, slug) {
  return crypto.createHmac("sha256", process.env.SESSION_SECRET).update(`view-v1:${linkId}:${slug}`).digest("hex");
}

export function viewToken(linkId, slug) {
  return `${linkId}.${slug}.${viewSig(linkId, slug)}`;
}

export function readView(cookieValue) {
  if (!authConfigured() || !cookieValue) return null;
  const [linkId, slug, sig] = String(cookieValue).split(".");
  if (!linkId || !slug || !sig || !/^\d+$/.test(linkId)) return null;
  return equal(sig, viewSig(linkId, slug)) ? { linkId: Number(linkId), slug } : null;
}
