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
