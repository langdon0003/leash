// nexxo-fp: b7550f4d
// Passkeys (WebAuthn) via @simplewebauthn/server v14. Challenges live in Postgres, expire in
// 5 minutes and are consumed atomically (single use) before the signature is checked.
import { headers } from "next/headers";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
  type WebAuthnCredential,
} from "@simplewebauthn/server";
import { query, type Tx } from "@/lib/db";
import { audit } from "./http";
import type { User } from "./session";

export type Purpose = "register" | "login" | "approve";
export type RpContext = { rpID: string; origin: string };

export const CHALLENGE_TTL_MIN = 5;
const RP_NAME = "Leash";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: unknown): s is string => typeof s === "string" && UUID_RE.test(s);

/** rpID = WEBAUTHN_RP_ID or request host (no port); origin = APP_ORIGIN or the request's own origin. */
export function rpFromHeaders(h: Headers): RpContext {
  const host = h.get("host") ?? h.get("x-forwarded-host") ?? "localhost";
  const hostname = host.replace(/:\d+$/, "");
  const rpID = process.env.WEBAUTHN_RP_ID ?? hostname;
  let origin = process.env.APP_ORIGIN;
  if (!origin) {
    const o = h.get("origin");
    if (o && safeHost(o) === host) origin = o;
    else {
      const proto = h.get("x-forwarded-proto") ?? (/^(localhost|127\.0\.0\.1)$/.test(hostname) ? "http" : "https");
      origin = `${proto}://${host}`;
    }
  }
  return { rpID, origin: origin.replace(/\/$/, "") };
}

function safeHost(u: string): string | null {
  try { return new URL(u).host; } catch { return null; }
}

export async function rpContext(): Promise<RpContext> {
  return rpFromHeaders(await headers());
}

// ───────── challenges ─────────

export async function storeChallenge(c: { challenge: string; purpose: Purpose; userId?: string | null; subjectId?: string | null }, t?: Tx) {
  const sql = `INSERT INTO webauthn_challenges (challenge, purpose, user_id, subject_id, expires_at)
               VALUES ($1, $2, $3, $4, now() + make_interval(mins => $5::int))`;
  const params = [c.challenge, c.purpose, c.userId ?? null, c.subjectId ?? null, CHALLENGE_TTL_MIN];
  if (t) await t.query(sql, params); else await query(sql, params);
}

/**
 * Atomically mark a challenge used. Returns true only for the first caller, and only if the
 * challenge exists, is unexpired and matches purpose (+ user / subject when given).
 */
export async function consumeChallenge(challenge: string, purpose: Purpose, bind: { userId?: string; subjectId?: string } = {}): Promise<boolean> {
  if (!challenge || challenge.length > 512) return false;
  const rows = await query(
    `UPDATE webauthn_challenges SET used_at = now()
     WHERE challenge = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now()
       AND ($3::uuid IS NULL OR user_id = $3::uuid)
       AND ($4::uuid IS NULL OR subject_id = $4::uuid)
     RETURNING id`,
    [challenge, purpose, bind.userId ?? null, bind.subjectId ?? null],
  );
  return rows.length === 1;
}

/** The challenge the authenticator signed over, read from clientDataJSON (verified again by the library). */
export function challengeOf(resp: { response?: { clientDataJSON?: unknown } }): string {
  try {
    const raw = resp.response?.clientDataJSON;
    if (typeof raw !== "string") return "";
    const c = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")).challenge;
    return typeof c === "string" ? c : "";
  } catch {
    return "";
  }
}

// ───────── passkey storage ─────────

type PasskeyRow = { id: string; user_id: string; public_key: Uint8Array; counter: string | number; transports: string[] };

export async function passkeysOf(userId: string) {
  return query<{ id: string; name: string; created_at: Date; transports: string[] }>(
    "SELECT id, name, created_at, transports FROM passkeys WHERE user_id = $1 ORDER BY created_at", [userId]);
}

export async function findPasskey(credentialId: string): Promise<PasskeyRow | null> {
  if (typeof credentialId !== "string" || !credentialId) return null;
  const rows = await query<PasskeyRow>("SELECT id, user_id, public_key, counter, transports FROM passkeys WHERE id = $1", [credentialId]);
  return rows[0] ?? null;
}

export function toCredential(p: PasskeyRow): WebAuthnCredential {
  return { id: p.id, publicKey: new Uint8Array(p.public_key), counter: Number(p.counter), transports: p.transports };
}

export async function touchPasskey(id: string, counter: number) {
  await query("UPDATE passkeys SET counter = $2, last_used_at = now() WHERE id = $1", [id, counter]);
}

function deviceName(ua: string | null): string {
  if (!ua) return "Passkey";
  const os = /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Android/.test(ua) ? "Android"
    : /Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : null;
  return os ? `Passkey on ${os}` : "Passkey";
}

// ───────── registration (session required) ─────────

export async function registrationOptions(user: User, rp: RpContext): Promise<PublicKeyCredentialCreationOptionsJSON> {
  const existing = await passkeysOf(user.id);
  const opts = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: rp.rpID,
    userName: user.email,
    userDisplayName: user.email,
    userID: new TextEncoder().encode(user.id),
    attestationType: "none",
    excludeCredentials: existing.map((p) => ({ id: p.id, transports: p.transports })),
    authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
    timeout: CHALLENGE_TTL_MIN * 60_000,
  });
  await storeChallenge({ challenge: opts.challenge, purpose: "register", userId: user.id });
  return opts;
}

export async function verifyRegistration(user: User, rp: RpContext, response: RegistrationResponseJSON, userAgent: string | null) {
  const challenge = challengeOf(response);
  if (!(await consumeChallenge(challenge, "register", { userId: user.id }))) return { ok: false as const, reason: "challenge_invalid" };
  let v;
  try {
    v = await verifyRegistrationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: rp.origin,
      expectedRPID: rp.rpID,
      requireUserVerification: false,
    });
  } catch {
    return { ok: false as const, reason: "verification_failed" };
  }
  if (!v.verified) return { ok: false as const, reason: "verification_failed" };
  const { credential } = v.registrationInfo;
  const name = deviceName(userAgent);
  const rows = await query(
    `INSERT INTO passkeys (id, user_id, public_key, counter, transports, name) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (id) DO NOTHING RETURNING id`,
    [credential.id, user.id, Buffer.from(credential.publicKey), credential.counter, credential.transports ?? [], name],
  );
  if (rows.length === 0) return { ok: false as const, reason: "already_registered" };
  await audit(null, `user:${user.id}`, "passkey_added", user.id, { credentialId: credential.id, name });
  return { ok: true as const, id: credential.id, name };
}

// ───────── usernameless login (discoverable credentials) ─────────

export async function loginOptions(rp: RpContext): Promise<PublicKeyCredentialRequestOptionsJSON> {
  const opts = await generateAuthenticationOptions({
    rpID: rp.rpID,
    allowCredentials: [], // empty: browser offers any passkey for this site (also enables autofill UI)
    userVerification: "preferred",
    timeout: CHALLENGE_TTL_MIN * 60_000,
  });
  await storeChallenge({ challenge: opts.challenge, purpose: "login" });
  return opts;
}

export async function verifyLogin(rp: RpContext, response: AuthenticationResponseJSON): Promise<string | null> {
  const challenge = challengeOf(response);
  if (!(await consumeChallenge(challenge, "login"))) return null;
  const pk = await findPasskey(response?.id);
  if (!pk) return null;
  try {
    const v = await verifyAuthenticationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: rp.origin,
      expectedRPID: rp.rpID,
      credential: toCredential(pk),
      requireUserVerification: false,
    });
    if (!v.verified) return null;
    await touchPasskey(pk.id, v.authenticationInfo.newCounter);
  } catch {
    return null;
  }
  await audit(null, `user:${pk.user_id}`, "login_passkey", pk.user_id, { credentialId: pk.id });
  return pk.user_id;
}
