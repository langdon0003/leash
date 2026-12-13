// nexxo-fp: 4d04a0f1
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { query, tx } from "@/lib/db";
import { sha256Hex } from "@/lib/crypto";
import { balanceOf, fundingAccount, post } from "@/core/ledger";
import { createMandate, listMandates, mandateForApiKey, revokeMandate, type MandateInput } from "@/core/mandates";
import { closeDb, createTestUser, resetDb } from "./helpers";

beforeAll(resetDb);
afterAll(closeDb);

const B = (n: number) => BigInt(n);
const DAY = 86_400_000;
let n = 0;
const key = () => `mandate-key-${Date.now()}-${n++}`;

export async function fundedUser(amount: number) {
  const u = await createTestUser();
  const funding = await fundingAccount(null);
  await tx((t) => post(t, { kind: "topup", legs: [{ accountId: funding, amount: B(-amount) }, { accountId: u.walletId, amount: B(amount) }] }));
  return u;
}

const input = (over: Partial<MandateInput> = {}): MandateInput => ({
  agentName: "Bill bot", purpose: "Pay utility bills", budget: B(500_000), perPaymentLimit: B(200_000),
  allowedMerchants: ["saigon-power", "aqua-hcmc"], allowRecurring: false, expiresAt: new Date(Date.now() + 7 * DAY), ...over,
});

describe("createMandate", () => {
  it("moves the budget wallet -> mandate account and returns the key once", async () => {
    const u = await fundedUser(1_000_000);
    const res = await createMandate(u.id, input(), key());
    expect(res.status).toBe(201);
    const body = res.body as { mandate: { id: string; remainingBudget: string; apiKeyPrefix: string }; apiKey: string };
    expect(body.apiKey).toMatch(/^lsh_[A-Za-z0-9_-]{43}$/);
    expect(body.mandate.remainingBudget).toBe("500000");
    expect(await balanceOf(null, u.walletId)).toBe(B(500_000));
    const [row] = await query<{ api_key_hash: string; api_key_prefix: string; account_id: string }>(
      "SELECT api_key_hash, api_key_prefix, account_id FROM mandates WHERE id = $1", [body.mandate.id]);
    expect(row.api_key_hash).toBe(sha256Hex(body.apiKey));
    expect(row.api_key_prefix).toBe(body.apiKey.slice(0, 12));
    expect(await balanceOf(null, row.account_id)).toBe(B(500_000));
    const m = await mandateForApiKey(`Bearer ${body.apiKey}`);
    expect(m?.id).toBe(body.mandate.id);
    const [a] = await query("SELECT 1 FROM audit_events WHERE action = 'mandate_created' AND subject = $1", [body.mandate.id]);
    expect(a).toBeTruthy();
  });

  it("is idempotent and never stores or replays the plaintext key", async () => {
    const u = await fundedUser(1_000_000);
    const k = key();
    const [a, b] = await Promise.all([createMandate(u.id, input(), k), createMandate(u.id, input(), k)]);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    const keys = [a, b].map((r) => (r.body as { apiKey: string | null }).apiKey);
    expect(keys.filter(Boolean)).toHaveLength(1);
    expect(await balanceOf(null, u.walletId)).toBe(B(500_000));
    const [{ c }] = await query<{ c: string }>("SELECT count(*)::text AS c FROM mandates WHERE user_id = $1", [u.id]);
    expect(c).toBe("1");
    const dump = JSON.stringify(await query("SELECT response FROM idempotency_keys WHERE key = $1", [k]));
    expect(dump).not.toContain(keys.find(Boolean)!);
  });

  it("validates input", async () => {
    const u = await fundedUser(1_000_000);
    const cases: Array<[Partial<MandateInput>, string]> = [
      [{ budget: B(2_000_000), perPaymentLimit: B(1) }, "insufficient_funds"],
      [{ perPaymentLimit: B(600_000) }, "invalid_mandate"],
      [{ allowedMerchants: ["nope"] }, "unknown_merchant"],
      [{ expiresAt: new Date(Date.now() - 1000) }, "invalid_mandate"],
      [{ expiresAt: new Date(Date.now() + 91 * DAY) }, "invalid_mandate"],
      [{ agentName: "" }, "invalid_mandate"],
      [{ purpose: "x".repeat(201) }, "invalid_mandate"],
    ];
    for (const [over, code] of cases) {
      const r = await createMandate(u.id, input(over), key());
      expect((r.body as { error: { code: string } }).error.code, JSON.stringify(over, (_k, v) => typeof v === "bigint" ? String(v) : v)).toBe(code);
    }
    expect(await balanceOf(null, u.walletId)).toBe(B(1_000_000));
  });

  it("rejects malformed and unknown keys", async () => {
    expect(await mandateForApiKey("Bearer nope")).toBeNull();
    expect(await mandateForApiKey("Bearer lsh_" + "a".repeat(43))).toBeNull();
  });
});

describe("revoke and expiry", () => {
  it("revoke releases the remainder to the wallet and is safe to repeat", async () => {
    const u = await fundedUser(1_000_000);
    const res = await createMandate(u.id, input(), key());
    const id = (res.body as { mandate: { id: string } }).mandate.id;
    const v = await revokeMandate(u.id, id);
    expect(v.status).toBe("revoked");
    expect(v.remainingBudget).toBe("0");
    expect(await balanceOf(null, u.walletId)).toBe(B(1_000_000));
    const again = await revokeMandate(u.id, id);
    expect(again.status).toBe("revoked");
    expect(await balanceOf(null, u.walletId)).toBe(B(1_000_000));
  });

  it("another user cannot revoke", async () => {
    const u = await fundedUser(1_000_000);
    const other = await createTestUser();
    const id = ((await createMandate(u.id, input(), key())).body as { mandate: { id: string } }).mandate.id;
    await expect(revokeMandate(other.id, id)).rejects.toMatchObject({ status: 404 });
  });

  it("listMandates lazily expires past-due mandates and releases funds", async () => {
    const u = await fundedUser(1_000_000);
    const id = ((await createMandate(u.id, input(), key())).body as { mandate: { id: string } }).mandate.id;
    await query("UPDATE mandates SET expires_at = now() - interval '1 second' WHERE id = $1", [id]);
    const [m] = await listMandates(u.id);
    expect(m.status).toBe("expired");
    expect(m.remainingBudget).toBe("0");
    expect(await balanceOf(null, u.walletId)).toBe(B(1_000_000));
  });
});
