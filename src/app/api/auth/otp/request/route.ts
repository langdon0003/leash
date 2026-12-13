// nexxo-fp: 7bb2025e
import { checkOrigin } from "@/auth/session";
import { issueOtp, normalizeEmail } from "@/auth/otp";
import { emailConfigured, sendOtpEmail } from "@/auth/email";
import { clientIp, jsonError, readJson } from "@/auth/http";
import { hit } from "@/auth/rate-limit";

// Same 200 body whether or not the email has an account: no enumeration.
const SENT = { ok: true, message: "If the address is valid, a 6-digit code is on its way." };

export async function POST(req: Request) {
  const bad = checkOrigin(req);
  if (bad) return bad;
  if (!hit(`otp-req:${clientIp(req)}`, 20, 10 * 60_000)) {
    return jsonError("rate_limited", "Too many requests. Try again in a few minutes.", 429, { "Retry-After": "600" });
  }
  const email = normalizeEmail((await readJson(req))?.email);
  if (!email) return jsonError("invalid_email", "Enter a valid email address.", 400);
  if (!emailConfigured()) return jsonError("email_unavailable", "Email sign-in is not configured on this server.", 503);

  const issued = await issueOtp(email);
  if (!issued.ok) {
    return jsonError("rate_limited", `Please wait ${issued.retryAfterSec}s before asking for another code.`, 429,
      { "Retry-After": String(issued.retryAfterSec) });
  }
  const sent = await sendOtpEmail(email, issued.code);
  if (sent === "unavailable" || sent === "failed") {
    return jsonError("email_unavailable", "We could not send the email right now. Try again later.", 503);
  }
  return Response.json(SENT);
}
