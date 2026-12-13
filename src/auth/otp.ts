// nexxo-fp: dbf0b962
// Email one-time codes. Only HMAC-SHA256(server secret, email|code) is stored, so a DB read
// does not reveal live codes. Newest code only, 10 min expiry, 5 attempts, per-email rate limit
// enforced in Postgres (works across server instances).
import { randomInt } from "node:crypto";
import { tx } from "@/lib/db";
import { hmacHex, safeEqualHex, serverSecret } from "@/lib/crypto";
import { audit } from "./http";

export const OTP_TTL_MIN = 10;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_MIN_INTERVAL_SEC = 60;
export const OTP_MAX_PER_HOUR = 5;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const e = input.trim().toLowerCase();
  return e.length <= 254 && EMAIL_RE.test(e) ? e : null;
}

export const otpMac = (email: string, code: string) => hmacHex(serverSecret(), `${email}|${code}`);

export type IssueResult = { ok: true; code: string } | { ok: false; reason: "rate_limited"; retryAfterSec: number };

/** Create a new code for `email` (already normalized). Returns the plaintext code for the mailer only. */
export async function issueOtp(email: string): Promise<IssueResult> {
  return tx(async (t) => {
    // Serialize issuance per email so two parallel requests cannot both slip past the limit.
    await t.query("SELECT pg_advisory_xact_lock(hashtext('otp:' || $1))", [email]);
    const [s] = await t.query<{ last_age: number | null; hour_count: number }>(
      `SELECT extract(epoch FROM now() - max(created_at))::float8 AS last_age,
              count(*) FILTER (WHERE created_at > now() - interval '1 hour')::int AS hour_count
       FROM email_otps WHERE email = $1`,
      [email],
    );
    const lastAge = s?.last_age == null ? null : Number(s.last_age);
    if (lastAge !== null && lastAge < OTP_MIN_INTERVAL_SEC) {
      return { ok: false as const, reason: "rate_limited" as const, retryAfterSec: Math.ceil(OTP_MIN_INTERVAL_SEC - lastAge) };
    }
    if (Number(s?.hour_count ?? 0) >= OTP_MAX_PER_HOUR) {
      return { ok: false as const, reason: "rate_limited" as const, retryAfterSec: 3600 };
    }
    const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
    await t.query(
      `INSERT INTO email_otps (email, code_mac, expires_at) VALUES ($1, $2, now() + make_interval(mins => $3::int))`,
      [email, otpMac(email, code), OTP_TTL_MIN],
    );
    return { ok: true as const, code };
  });
}

export type VerifyResult =
  | { ok: true; userId: string; created: boolean }
  | { ok: false; reason: "no_code" | "expired" | "too_many_attempts" | "invalid_code" };

/** Check a code. On success: consume it, create user + wallet on first sign-in (same tx), audit. */
export async function verifyOtp(email: string, code: string): Promise<VerifyResult> {
  if (!/^\d{6}$/.test(code)) return { ok: false, reason: "invalid_code" };
  return tx(async (t): Promise<VerifyResult> => {
    const [row] = await t.query<{ id: string; code_mac: string; attempts: number; expired: boolean; used: boolean }>(
      `SELECT id, code_mac, attempts, expires_at <= now() AS expired, used_at IS NOT NULL AS used
       FROM email_otps WHERE email = $1 ORDER BY created_at DESC, id DESC LIMIT 1 FOR UPDATE`,
      [email],
    );
    if (!row || row.used) return { ok: false, reason: "no_code" };
    if (row.expired) return { ok: false, reason: "expired" };
    if (row.attempts >= OTP_MAX_ATTEMPTS) return { ok: false, reason: "too_many_attempts" };
    if (!safeEqualHex(otpMac(email, code), row.code_mac)) {
      // Committed (we return, not throw), so wrong guesses count even though the login fails.
      await t.query("UPDATE email_otps SET attempts = attempts + 1 WHERE id = $1", [row.id]);
      return { ok: false, reason: row.attempts + 1 >= OTP_MAX_ATTEMPTS ? "too_many_attempts" : "invalid_code" };
    }
    await t.query("UPDATE email_otps SET used_at = now() WHERE id = $1", [row.id]);

    let created = false;
    let [user] = await t.query<{ id: string }>(
      "INSERT INTO users (email) VALUES ($1) ON CONFLICT (email) DO NOTHING RETURNING id", [email]);
    if (user) {
      created = true;
      await t.query("INSERT INTO accounts (kind, user_id, name) VALUES ('wallet', $1, 'Wallet')", [user.id]);
    } else {
      [user] = await t.query<{ id: string }>("SELECT id FROM users WHERE email = $1", [email]);
    }
    await audit(t, `user:${user.id}`, "login_otp", user.id, { created });
    return { ok: true, userId: user.id, created };
  });
}
