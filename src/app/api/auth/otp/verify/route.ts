// nexxo-fp: be2a9a94
import { checkOrigin, createSession } from "@/auth/session";
import { normalizeEmail, verifyOtp } from "@/auth/otp";
import { clientIp, jsonError, readJson } from "@/auth/http";
import { hit } from "@/auth/rate-limit";
import { query } from "@/lib/db";

const MESSAGES = {
  no_code: "No active code for this email. Ask for a new one.",
  expired: "This code has expired. Ask for a new one.",
  too_many_attempts: "Too many wrong tries. Ask for a new code.",
  invalid_code: "That code is not right. Check the email and try again.",
} as const;

export async function POST(req: Request) {
  const bad = checkOrigin(req);
  if (bad) return bad;
  if (!hit(`otp-verify:${clientIp(req)}`, 30, 10 * 60_000)) {
    return jsonError("rate_limited", "Too many attempts. Try again in a few minutes.", 429, { "Retry-After": "600" });
  }
  const body = await readJson(req);
  const email = normalizeEmail(body?.email);
  const code = typeof body?.code === "string" ? body.code.replace(/\s/g, "") : "";
  if (!email) return jsonError("invalid_email", "Enter a valid email address.", 400);

  const r = await verifyOtp(email, code);
  if (!r.ok) return jsonError(r.reason, MESSAGES[r.reason], 400);
  await createSession(r.userId);
  const [{ n }] = await query<{ n: number }>("SELECT count(*)::int AS n FROM passkeys WHERE user_id = $1", [r.userId]);
  return Response.json({ ok: true, hasPasskey: Number(n) > 0, newUser: r.created });
}
