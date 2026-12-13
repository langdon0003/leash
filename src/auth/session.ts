// nexxo-fp: 3692fb79
// Cookie sessions. The cookie holds a random 256-bit token; the DB holds only SHA-256(token),
// so a database leak does not leak live sessions. The core functions below take/return the
// raw token and do not touch next/headers, so tests can exercise them directly.
import { cookies } from "next/headers";
import { query } from "@/lib/db";
import { randomToken, sha256Hex } from "@/lib/crypto";
import { jsonError } from "./http";

export type User = { id: string; email: string };

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const isProd = () => process.env.NODE_ENV === "production";
/** `__Host-` forces Secure + Path=/ + no Domain, so subdomains cannot plant or read it. */
export const sessionCookieName = () => (isProd() ? "__Host-leash" : "leash");

// ───────── core (testable without a request) ─────────

export async function createSessionToken(userId: string, now = new Date()): Promise<{ token: string; expiresAt: Date }> {
  const token = randomToken(32);
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
  await query("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)", [sha256Hex(token), userId, expiresAt]);
  return { token, expiresAt };
}

export async function userForSessionToken(token: string | undefined | null): Promise<User | null> {
  if (!token || token.length > 128) return null;
  const rows = await query<User>(
    `SELECT u.id, u.email FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now()`,
    [sha256Hex(token)],
  );
  return rows[0] ?? null;
}

export async function revokeSessionToken(token: string): Promise<void> {
  await query("UPDATE sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL", [sha256Hex(token)]);
}

// ───────── Next.js wrappers (route handlers / server components) ─────────

export async function getUser(): Promise<User | null> {
  const jar = await cookies();
  return userForSessionToken(jar.get(sessionCookieName())?.value);
}

export async function createSession(userId: string): Promise<void> {
  const { token, expiresAt } = await createSessionToken(userId);
  const jar = await cookies();
  jar.set(sessionCookieName(), token, {
    httpOnly: true,
    secure: isProd(),
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
  });
}

export async function destroySession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(sessionCookieName())?.value;
  if (token) await revokeSessionToken(token);
  jar.delete({ name: sessionCookieName(), path: "/", secure: isProd(), httpOnly: true, sameSite: "lax" });
}

export function unauthorized(): Response {
  return jsonError("unauthorized", "Sign in required.", 401);
}

/**
 * CSRF guard for cookie-authenticated mutations. SameSite=Lax already blocks most cross-site
 * POSTs; this also requires the browser-set Origin header to match the Host we were reached on
 * (or APP_ORIGIN). Missing Origin on a mutation is rejected.
 */
export function checkOrigin(req: Request): Response | null {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method.toUpperCase())) return null;
  const origin = req.headers.get("origin");
  const host = req.headers.get("host") ?? req.headers.get("x-forwarded-host");
  let ok = false;
  if (origin && origin !== "null") {
    try {
      const o = new URL(origin);
      ok = (host !== null && o.host === host) || (!!process.env.APP_ORIGIN && o.origin === new URL(process.env.APP_ORIGIN).origin);
    } catch {
      ok = false;
    }
  }
  return ok ? null : jsonError("bad_origin", "Cross-origin request rejected.", 403);
}
