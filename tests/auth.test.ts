// nexxo-fp: 9f4fb590
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { query } from "@/lib/db";
import { hmacHex, serverSecret, sha256Hex } from "@/lib/crypto";
import { closeDb, createTestUser, resetDb } from "./helpers";
import { issueOtp, normalizeEmail, OTP_MAX_ATTEMPTS, verifyOtp } from "@/auth/otp";
import { checkOrigin, createSessionToken, revokeSessionToken, userForSessionToken } from "@/auth/session";
import { challengeOf, consumeChallenge, loginOptions, rpFromHeaders, storeChallenge, verifyLogin } from "@/auth/webauthn";
import { stepUpOptionsFor, verifyStepUpFor } from "@/auth/stepup";

beforeAll(resetDb);
afterAll(closeDb);

const uniq = () => `t${Math.random().toString(36).slice(2, 10)}@example.com`;
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, "0");

async function issue(email: string) {
  const r = await issueOtp(email);
  if (!r.ok) throw new Error("rate limited");
  return r.code;
}

describe("email OTP", () => {
  it("normalizes email", () => {
    expect(normalizeEmail("  Foo@Example.COM ")).toBe("foo@example.com");
    expect(normalizeEmail("nope")).toBeNull();
    expect(normalizeEmail(42)).toBeNull();
  });

  it("stores only an HMAC of the code, never the plaintext", async () => {
    const email = uniq();
    const code = await issue(email);
    expect(code).toMatch(/^\d{6}$/);
    const [row] = await query<{ code_mac: string }>("SELECT code_mac FROM email_otps WHERE email = $1", [email]);
    expect(row.code_mac).toBe(hmacHex(serverSecret(), `${email}|${code}`));
    expect(row.code_mac).not.toContain(code);
    const dump = JSON.stringify(await query("SELECT * FROM email_otps WHERE email = $1", [email]));
    expect(dump).not.toContain(`"${code}"`);
  });

  it("first verify creates user + exactly one wallet; second login reuses them", async () => {
    const email = uniq();
    const r1 = await verifyOtp(email, await issue(email));
    expect(r1).toMatchObject({ ok: true, created: true });
    await query("UPDATE email_otps SET created_at = created_at - interval '2 minutes' WHERE email = $1", [email]);
    const r2 = await verifyOtp(email, await issue(email));
    expect(r2).toMatchObject({ ok: true, created: false });
    if (!r1.ok || !r2.ok) throw new Error();
    expect(r2.userId).toBe(r1.userId);
    const users = await query("SELECT id FROM users WHERE email = $1", [email]);
    const wallets = await query("SELECT id FROM accounts WHERE user_id = $1 AND kind = 'wallet'", [r1.userId]);
    expect(users).toHaveLength(1);
    expect(wallets).toHaveLength(1);
    const audits = await query("SELECT 1 FROM audit_events WHERE action = 'login_otp' AND subject = $1", [r1.userId]);
    expect(audits).toHaveLength(2);
  });

  it("rejects reuse of a consumed code", async () => {
    const email = uniq();
    const code = await issue(email);
    expect((await verifyOtp(email, code)).ok).toBe(true);
    expect(await verifyOtp(email, code)).toEqual({ ok: false, reason: "no_code" });
  });

  it("counts wrong guesses and locks after 5, even for the right code", async () => {
    const email = uniq();
    const code = await issue(email);
    for (let i = 1; i < OTP_MAX_ATTEMPTS; i++) expect(await verifyOtp(email, wrong(code))).toEqual({ ok: false, reason: "invalid_code" });
    expect(await verifyOtp(email, wrong(code))).toEqual({ ok: false, reason: "too_many_attempts" });
    const [row] = await query<{ attempts: number }>("SELECT attempts FROM email_otps WHERE email = $1", [email]);
    expect(row.attempts).toBe(OTP_MAX_ATTEMPTS);
    expect(await verifyOtp(email, code)).toEqual({ ok: false, reason: "too_many_attempts" });
    expect(await query("SELECT 1 FROM users WHERE email = $1", [email])).toHaveLength(0);
  });

  it("rejects expired codes", async () => {
    const email = uniq();
    const code = await issue(email);
    await query("UPDATE email_otps SET expires_at = now() - interval '1 second' WHERE email = $1", [email]);
    expect(await verifyOtp(email, code)).toEqual({ ok: false, reason: "expired" });
  });

  it("only the newest code is valid", async () => {
    const email = uniq();
    const oldCode = await issue(email);
    await query("UPDATE email_otps SET created_at = created_at - interval '2 minutes' WHERE email = $1", [email]);
    const newCode = await issue(email);
    if (oldCode !== newCode) expect((await verifyOtp(email, oldCode)).ok).toBe(false);
    expect((await verifyOtp(email, newCode)).ok).toBe(true);
  });

  it("rejects malformed codes without touching attempts", async () => {
    const email = uniq();
    await issue(email);
    expect(await verifyOtp(email, "12ab56")).toEqual({ ok: false, reason: "invalid_code" });
    const [row] = await query<{ attempts: number }>("SELECT attempts FROM email_otps WHERE email = $1", [email]);
    expect(row.attempts).toBe(0);
  });

  it("rate limits: 1 per 60 s and 5 per hour per email", async () => {
    const email = uniq();
    await issue(email);
    const again = await issueOtp(email);
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.retryAfterSec).toBeGreaterThan(0);
    for (let i = 0; i < 4; i++) {
      await query("UPDATE email_otps SET created_at = created_at - interval '61 seconds' WHERE email = $1", [email]);
      await issue(email);
    }
    await query("UPDATE email_otps SET created_at = created_at - interval '61 seconds' WHERE email = $1", [email]);
    expect((await issueOtp(email)).ok).toBe(false); // 6th in the hour
    expect(await query("SELECT 1 FROM email_otps WHERE email = $1", [email])).toHaveLength(5);
  });

  it("parallel requests for one email issue only one code", async () => {
    const email = uniq();
    const results = await Promise.all(Array.from({ length: 5 }, () => issueOtp(email)));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
  });
});

describe("sessions", () => {
  it("stores only SHA-256(token) and resolves the user", async () => {
    const u = await createTestUser();
    const { token, expiresAt } = await createSessionToken(u.id);
    expect(token.length).toBeGreaterThanOrEqual(43); // 32 bytes base64url
    expect(expiresAt.getTime() - Date.now()).toBeGreaterThan(6.9 * 24 * 3600 * 1000);
    expect(await query("SELECT 1 FROM sessions WHERE token_hash = $1", [token])).toHaveLength(0);
    expect(await query("SELECT 1 FROM sessions WHERE token_hash = $1", [sha256Hex(token)])).toHaveLength(1);
    expect(await userForSessionToken(token)).toEqual({ id: u.id, email: u.email });
    expect(await userForSessionToken(token + "x")).toBeNull();
    expect(await userForSessionToken(undefined)).toBeNull();
  });

  it("rejects expired and revoked sessions", async () => {
    const u = await createTestUser();
    const a = await createSessionToken(u.id);
    await query("UPDATE sessions SET expires_at = now() - interval '1 second' WHERE token_hash = $1", [sha256Hex(a.token)]);
    expect(await userForSessionToken(a.token)).toBeNull();
    const b = await createSessionToken(u.id);
    expect(await userForSessionToken(b.token)).not.toBeNull();
    await revokeSessionToken(b.token);
    expect(await userForSessionToken(b.token)).toBeNull();
  });

  it("checkOrigin blocks cross-site mutations", () => {
    const mk = (method: string, h: Record<string, string>) => new Request("http://localhost:3000/api/x", { method, headers: h });
    expect(checkOrigin(mk("GET", {}))).toBeNull();
    expect(checkOrigin(mk("POST", { host: "localhost:3000", origin: "http://localhost:3000" }))).toBeNull();
    expect(checkOrigin(mk("POST", { host: "localhost:3000", origin: "https://evil.example" }))?.status).toBe(403);
    expect(checkOrigin(mk("POST", { host: "localhost:3000" }))?.status).toBe(403);
    expect(checkOrigin(mk("POST", { host: "localhost:3000", origin: "null" }))?.status).toBe(403);
  });
});

describe("webauthn challenges", () => {
  it("are single use, even under concurrency", async () => {
    const challenge = `c-${randomUUID()}`;
    await storeChallenge({ challenge, purpose: "login" });
    const results = await Promise.all(Array.from({ length: 5 }, () => consumeChallenge(challenge, "login")));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await consumeChallenge(challenge, "login")).toBe(false);
  });

  it("expire and are bound to purpose, user and subject", async () => {
    const u = await createTestUser();
    const other = await createTestUser();
    const subject = randomUUID();
    const c1 = `c-${randomUUID()}`;
    await storeChallenge({ challenge: c1, purpose: "approve", userId: u.id, subjectId: subject });
    expect(await consumeChallenge(c1, "login")).toBe(false);
    expect(await consumeChallenge(c1, "approve", { userId: other.id, subjectId: subject })).toBe(false);
    expect(await consumeChallenge(c1, "approve", { userId: u.id, subjectId: randomUUID() })).toBe(false);
    expect(await consumeChallenge(c1, "approve", { userId: u.id, subjectId: subject })).toBe(true);

    const c2 = `c-${randomUUID()}`;
    await storeChallenge({ challenge: c2, purpose: "login" });
    await query("UPDATE webauthn_challenges SET expires_at = now() - interval '1 second' WHERE challenge = $1", [c2]);
    expect(await consumeChallenge(c2, "login")).toBe(false);
  });

  it("step-up options are bound to user+subject and require UV; forged responses fail", async () => {
    const u = await createTestUser();
    await query("INSERT INTO passkeys (id, user_id, public_key) VALUES ('cred-1', $1, '\\x00')", [u.id]);
    const subject = randomUUID();
    const rp = { rpID: "localhost", origin: "http://localhost:3000" };
    const opts = await stepUpOptionsFor(rp, u.id, subject);
    expect(opts.userVerification).toBe("required");
    expect(opts.allowCredentials?.map((c) => c.id)).toEqual(["cred-1"]);
    const [row] = await query<{ user_id: string; subject_id: string; purpose: string }>(
      "SELECT user_id, subject_id, purpose FROM webauthn_challenges WHERE challenge = $1", [opts.challenge]);
    expect(row).toEqual({ user_id: u.id, subject_id: subject, purpose: "approve" });

    const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: opts.challenge, origin: rp.origin })).toString("base64url");
    const forged = { id: "cred-1", rawId: "cred-1", type: "public-key", clientExtensionResults: {},
      response: { clientDataJSON, authenticatorData: "AA", signature: "AA" } } as never;
    expect(challengeOf(forged)).toBe(opts.challenge);
    // Another user cannot use it, and the bad signature fails; the challenge is burned either way.
    const other = await createTestUser();
    expect(await verifyStepUpFor(rp, other.id, subject, forged)).toBe(false);
    expect(await verifyStepUpFor(rp, u.id, subject, forged)).toBe(false);
    expect(await verifyStepUpFor(rp, u.id, subject, forged)).toBe(false);
  });

  it("derives rpID and origin from the request host", () => {
    const h = new Headers({ host: "localhost:3000", origin: "http://localhost:3000" });
    expect(rpFromHeaders(h)).toEqual({ rpID: "localhost", origin: "http://localhost:3000" });
    const h2 = new Headers({ host: "leash.example.com", origin: "https://evil.example" });
    expect(rpFromHeaders(h2)).toEqual({ rpID: "leash.example.com", origin: "https://leash.example.com" });
  });
});

// Minimal software authenticator (ES256), enough to exercise the real signature checks.
function softAuthenticator(credId: string) {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  const x = Buffer.from(jwk.x!, "base64url"), y = Buffer.from(jwk.y!, "base64url");
  // COSE_Key {1:2(EC2), 3:-7(ES256), -1:1(P-256), -2:x, -3:y} in CBOR
  const cose = Buffer.concat([Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]), x, Buffer.from([0x22, 0x58, 0x20]), y]);
  let counter = 0;
  return {
    cose,
    assert(challenge: string, rp: { rpID: string; origin: string }, opts: { uv: boolean }) {
      const clientData = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge, origin: rp.origin, crossOrigin: false }));
      const flags = 0x01 | (opts.uv ? 0x04 : 0); // UP | UV
      const authData = Buffer.alloc(37);
      createHash("sha256").update(rp.rpID).digest().copy(authData, 0);
      authData[32] = flags;
      authData.writeUInt32BE(++counter, 33);
      const signature = sign("sha256", Buffer.concat([authData, createHash("sha256").update(clientData).digest()]), privateKey);
      return {
        id: credId, rawId: credId, type: "public-key", clientExtensionResults: {}, authenticatorAttachment: "platform",
        response: { clientDataJSON: clientData.toString("base64url"), authenticatorData: authData.toString("base64url"), signature: signature.toString("base64url") },
      } as never;
    },
  };
}

describe("passkey signatures (software authenticator)", () => {
  const rp = { rpID: "localhost", origin: "http://localhost:3000" };

  it("usernameless login verifies, updates counter, and the challenge cannot be replayed", async () => {
    const u = await createTestUser();
    const credId = Buffer.from(randomUUID()).toString("base64url");
    const a = softAuthenticator(credId);
    await query("INSERT INTO passkeys (id, user_id, public_key) VALUES ($1, $2, $3)", [credId, u.id, a.cose]);
    const opts = await loginOptions(rp);
    expect(opts.allowCredentials).toEqual([]);
    const resp = a.assert(opts.challenge, rp, { uv: true });
    expect(await verifyLogin(rp, resp)).toBe(u.id);
    expect(await verifyLogin(rp, resp)).toBeNull(); // replay
    const [pk] = await query<{ counter: string; last_used_at: Date | null }>("SELECT counter, last_used_at FROM passkeys WHERE id = $1", [credId]);
    expect(Number(pk.counter)).toBe(1);
    expect(pk.last_used_at).not.toBeNull();
    // wrong origin is rejected
    const o2 = await loginOptions(rp);
    expect(await verifyLogin(rp, a.assert(o2.challenge, { ...rp, origin: "https://evil.example" }, { uv: true }))).toBeNull();
  });

  it("step-up passes only with UV, right user, right subject, once", async () => {
    const u = await createTestUser();
    const credId = Buffer.from(randomUUID()).toString("base64url");
    const a = softAuthenticator(credId);
    await query("INSERT INTO passkeys (id, user_id, public_key) VALUES ($1, $2, $3)", [credId, u.id, a.cose]);
    const subject = randomUUID();

    const noUv = await stepUpOptionsFor(rp, u.id, subject);
    expect(await verifyStepUpFor(rp, u.id, subject, a.assert(noUv.challenge, rp, { uv: false }))).toBe(false);

    const other = randomUUID();
    const wrongSubject = await stepUpOptionsFor(rp, u.id, other);
    expect(await verifyStepUpFor(rp, u.id, subject, a.assert(wrongSubject.challenge, rp, { uv: true }))).toBe(false);

    const ok = await stepUpOptionsFor(rp, u.id, subject);
    const resp = a.assert(ok.challenge, rp, { uv: true });
    expect(await verifyStepUpFor(rp, u.id, subject, resp)).toBe(true);
    expect(await verifyStepUpFor(rp, u.id, subject, resp)).toBe(false); // single use

    // Someone else's valid passkey cannot approve this user's payment.
    const mallory = await createTestUser();
    const credM = Buffer.from(randomUUID()).toString("base64url");
    const m = softAuthenticator(credM);
    await query("INSERT INTO passkeys (id, user_id, public_key) VALUES ($1, $2, $3)", [credM, mallory.id, m.cose]);
    const o3 = await stepUpOptionsFor(rp, u.id, subject);
    expect(await verifyStepUpFor(rp, u.id, subject, m.assert(o3.challenge, rp, { uv: true }))).toBe(false);
  });
});
