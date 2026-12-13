// nexxo-fp: 92e3f1c2
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { query, tx } from "@/lib/db";
import { runInvariants } from "@/core/invariants";
import { createAccount, fundingAccount, post } from "@/core/ledger";
import { sha256Hex } from "@/lib/crypto";
import { closeDb, createTestUser, resetDb } from "./helpers";

beforeAll(resetDb);
afterAll(closeDb);

describe("runInvariants", () => {
  it("all checks pass on an empty database", async () => {
    const checks = await runInvariants();
    expect(checks.length).toBeGreaterThanOrEqual(6);
    expect(checks.filter((c) => !c.ok)).toEqual([]);
  });

  it("all checks pass on a healthy database with a funded mandate, a payment and a release", async () => {
    const u = await createTestUser();
    const [merchant] = await query<{ id: string; account_id: string }>("SELECT id, account_id FROM merchants LIMIT 1");
    await tx(async (t) => {
      const f = await fundingAccount(t);
      await post(t, { kind: "topup", legs: [{ accountId: f, amount: BigInt(-1_000_000) }, { accountId: u.walletId, amount: BigInt(1_000_000) }] });
      const acc = await createAccount(t, { kind: "mandate", userId: u.id, name: "Mandate: bills" });
      const [m] = await t.query<{ id: string }>(
        `INSERT INTO mandates (user_id, agent_name, purpose, account_id, budget, per_payment_limit, allowed_merchants, expires_at, api_key_hash, api_key_prefix)
         VALUES ($1, 'bot', 'bills', $2, 300000, 100000, $3, now() + interval '1 day', $4, 'lsh_x') RETURNING id`,
        [u.id, acc, [merchant.id], sha256Hex(acc)]);
      await post(t, { kind: "mandate_fund", refId: m.id, legs: [{ accountId: u.walletId, amount: BigInt(-300_000) }, { accountId: acc, amount: BigInt(300_000) }] });
      const [pr] = await t.query<{ id: string }>(
        `INSERT INTO payment_requests (mandate_id, merchant_id, amount, description, status, decision_reason)
         VALUES ($1, $2, 50000, 'power', 'completed', 'within_policy') RETURNING id`, [m.id, merchant.id]);
      const p = await post(t, { kind: "agent_payment", refId: pr.id, legs: [{ accountId: acc, amount: BigInt(-50_000) }, { accountId: merchant.account_id, amount: BigInt(50_000) }] });
      await t.query("UPDATE payment_requests SET transaction_id = $1 WHERE id = $2", [p.id, pr.id]);
      await post(t, { kind: "mandate_release", refId: m.id, legs: [{ accountId: acc, amount: BigInt(-250_000) }, { accountId: u.walletId, amount: BigInt(250_000) }] });
      await t.query("UPDATE mandates SET status = 'revoked', closed_at = now() WHERE id = $1", [m.id]);
    });
    const checks = await runInvariants();
    expect(checks.filter((c) => !c.ok)).toEqual([]);
  });

  it("flags a completed payment with no ledger transaction", async () => {
    const [m] = await query<{ id: string }>("SELECT id FROM mandates LIMIT 1");
    const [merchant] = await query<{ id: string }>("SELECT id FROM merchants LIMIT 1");
    await query(
      `INSERT INTO payment_requests (mandate_id, merchant_id, amount, description, status, decision_reason)
       VALUES ($1, $2, 1, 'ghost', 'completed', 'within_policy')`, [m.id, merchant.id]);
    const checks = await runInvariants();
    const bad = checks.filter((c) => !c.ok).map((c) => c.name);
    expect(bad).toContain("completed_payments_have_one_ledger_tx");
    expect(bad).toContain("mandate_balances_match_policy");
  });
});
