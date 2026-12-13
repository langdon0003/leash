// nexxo-fp: 0037c029
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { query, tx } from "@/lib/db";
import { balanceOf, fundingAccount, post } from "@/core/ledger";
import { createMandate, loadMandate, revokeMandate, type MandateInput, type MandateRow } from "@/core/mandates";
import { approvePayment, declinePayment, listPaymentRequests, requestPayment } from "@/core/payments";
import { closeDb, createTestUser, resetDb } from "./helpers";

beforeAll(resetDb);
afterAll(closeDb);

const B = (n: number) => BigInt(n);
const DAY = 86_400_000;
let n = 0;
const key = () => `pay-key-${Date.now()}-${n++}`;

type Body = { id: string; status: string; decisionReason: string; amount: string; remainingBudget: string };

async function setup(over: Partial<MandateInput> = {}, wallet = 2_000_000) {
  const u = await createTestUser();
  const funding = await fundingAccount(null);
  await tx((t) => post(t, { kind: "topup", legs: [{ accountId: funding, amount: B(-wallet) }, { accountId: u.walletId, amount: B(wallet) }] }));
  const res = await createMandate(u.id, {
    agentName: "Travel bot", purpose: "Book trips", budget: B(1_000_000), perPaymentLimit: B(300_000),
    allowedMerchants: ["skyfly-air", "staynow"], allowRecurring: false, expiresAt: new Date(Date.now() + 7 * DAY), ...over,
  }, key());
  expect(res.status).toBe(201);
  const m = (await loadMandate(null, (res.body as { mandate: { id: string } }).mandate.id))!;
  return { u, m };
}

const pay = (m: MandateRow, amount: number, merchantId = "skyfly-air", recurring = false, k = key()) =>
  requestPayment(m, { merchantId, amount: B(amount), description: "test payment", recurring }, k);

const merchantBalance = async (id: string) => {
  const [r] = await query<{ account_id: string }>("SELECT account_id FROM merchants WHERE id = $1", [id]);
  return balanceOf(null, r.account_id);
};

describe("policy", () => {
  it("within policy -> completed, 201, money moves mandate -> merchant", async () => {
    const { m } = await setup();
    const before = await merchantBalance("skyfly-air");
    const r = await pay(m, 250_000);
    const b = r.body as Body;
    expect(r.status).toBe(201);
    expect(b).toMatchObject({ status: "completed", decisionReason: "within_policy", amount: "250000", remainingBudget: "750000" });
    expect(await balanceOf(null, m.accountId)).toBe(B(750_000));
    expect(await merchantBalance("skyfly-air")).toBe(before + B(250_000));
    const [row] = await query<{ transaction_id: string | null }>("SELECT transaction_id FROM payment_requests WHERE id = $1", [b.id]);
    expect(row.transaction_id).toBeTruthy();
  });

  it("merchant not allowed -> pending_approval 202, no money moves", async () => {
    const { m } = await setup();
    const r = await pay(m, 100_000, "shady-giftcards");
    expect(r.status).toBe(202);
    expect(r.body).toMatchObject({ status: "pending_approval", decisionReason: "merchant_not_allowed", remainingBudget: "1000000" });
    expect(await balanceOf(null, m.accountId)).toBe(B(1_000_000));
  });

  it("over per-payment limit -> pending_approval", async () => {
    const { m } = await setup();
    const r = await pay(m, 300_001);
    expect(r.status).toBe(202);
    expect(r.body).toMatchObject({ decisionReason: "over_per_payment_limit" });
  });

  it("recurring not allowed -> pending_approval; allowed when the mandate permits it", async () => {
    const { m } = await setup();
    expect((await pay(m, 1000, "skyfly-air", true)).body).toMatchObject({ status: "pending_approval", decisionReason: "recurring_not_allowed" });
    const { m: m2 } = await setup({ allowRecurring: true });
    expect((await pay(m2, 1000, "skyfly-air", true)).body).toMatchObject({ status: "completed" });
  });

  it("amount over remaining budget -> declined 402 (checked before the allow-list)", async () => {
    const { m } = await setup({ perPaymentLimit: B(1_000_000) });
    expect((await pay(m, 900_000)).status).toBe(201);
    const r = await pay(m, 200_000, "shady-giftcards");
    expect(r.status).toBe(402);
    expect(r.body).toMatchObject({ status: "declined", decisionReason: "insufficient_budget", remainingBudget: "100000" });
  });

  it("revoked mandate -> declined mandate_inactive; revoke released the exact remainder", async () => {
    const { u, m } = await setup();
    await pay(m, 123_456);
    const wallet = await balanceOf(null, u.walletId);
    const v = await revokeMandate(u.id, m.id);
    expect(v.remainingBudget).toBe("0");
    expect(await balanceOf(null, u.walletId)).toBe(wallet + B(1_000_000 - 123_456));
    const r = await pay(m, 1000);
    expect(r.status).toBe(402);
    expect(r.body).toMatchObject({ decisionReason: "mandate_inactive" });
  });

  it("expired mandate is lazily released on the next payment attempt", async () => {
    const { u, m } = await setup();
    const wallet = await balanceOf(null, u.walletId);
    await query("UPDATE mandates SET expires_at = now() - interval '1 second' WHERE id = $1", [m.id]);
    const r = await pay(m, 1000);
    expect(r.body).toMatchObject({ status: "declined", decisionReason: "mandate_inactive", remainingBudget: "0" });
    expect((await loadMandate(null, m.id))!.status).toBe("expired");
    expect(await balanceOf(null, u.walletId)).toBe(wallet + B(1_000_000));
  });

  it("rejects bad input without recording a request", async () => {
    const { m } = await setup();
    expect((await requestPayment(m, { merchantId: "nope", amount: B(1), description: "x", recurring: false }, key())).status).toBe(400);
    expect((await requestPayment(m, { merchantId: "skyfly-air", amount: B(1), description: "", recurring: false }, key())).status).toBe(400);
    const [{ c }] = await query<{ c: string }>("SELECT count(*)::text AS c FROM payment_requests WHERE mandate_id = $1", [m.id]);
    expect(c).toBe("0");
  });
});

describe("safety under concurrency", () => {
  it("40 concurrent random payments can never exceed the budget", async () => {
    const { m } = await setup({ budget: B(1_000_000), perPaymentLimit: B(1_000_000) });
    const amounts = Array.from({ length: 40 }, () => 10_000 + Math.floor(Math.random() * 90_000));
    const results = await Promise.all(amounts.map((a) => pay(m, a)));
    const completed = results.filter((r) => (r.body as Body).status === "completed");
    const spent = completed.reduce((s, r) => s + BigInt((r.body as Body).amount), B(0));
    expect(spent <= B(1_000_000)).toBe(true);
    const bal = await balanceOf(null, m.accountId);
    expect(bal >= B(0)).toBe(true);
    expect(bal).toBe(B(1_000_000) - spent);
    for (const r of results) expect([201, 402]).toContain(r.status);
    // Every declined payment really did not fit at the moment it was decided.
    expect(results.filter((r) => r.status === 402).every((r) => (r.body as Body).decisionReason === "insufficient_budget")).toBe(true);
    const [s] = await query<{ s: string }>(
      "SELECT coalesce(sum(amount),0)::text AS s FROM payment_requests WHERE mandate_id = $1 AND status = 'completed'", [m.id]);
    expect(BigInt(s.s)).toBe(spent);
  });

  it("the same idempotency key sent 10x concurrently pays once", async () => {
    const { m } = await setup();
    const k = key();
    const results = await Promise.all(Array.from({ length: 10 }, () => pay(m, 50_000, "skyfly-air", false, k)));
    expect(new Set(results.map((r) => (r.body as Body).id)).size).toBe(1);
    expect(results.filter((r) => !r.replayed)).toHaveLength(1);
    expect(await balanceOf(null, m.accountId)).toBe(B(950_000));
    const [{ c }] = await query<{ c: string }>("SELECT count(*)::text AS c FROM payment_requests WHERE mandate_id = $1", [m.id]);
    expect(c).toBe("1");
  });

  it("same key with a different body is refused", async () => {
    const { m } = await setup();
    const k = key();
    await pay(m, 1000, "skyfly-air", false, k);
    const r = await pay(m, 2000, "skyfly-air", false, k);
    expect(r.status).toBe(422);
  });
});

describe("approval", () => {
  it("approve pays a pending request and re-checks the budget", async () => {
    const { u, m } = await setup({ perPaymentLimit: B(100_000) });
    const p1 = (await pay(m, 600_000)).body as Body; // over limit -> pending
    const p2 = (await pay(m, 500_000)).body as Body; // pending too
    expect(p1.status).toBe("pending_approval");
    const a1 = await approvePayment(u.id, p1.id);
    expect(a1).toMatchObject({ status: "completed", decisionReason: "approved_by_user" });
    expect(a1.transactionId).toBeTruthy();
    expect(await balanceOf(null, m.accountId)).toBe(B(400_000));
    const a2 = await approvePayment(u.id, p2.id); // only 400k left
    expect(a2).toMatchObject({ status: "declined", decisionReason: "insufficient_budget" });
    expect(await balanceOf(null, m.accountId)).toBe(B(400_000));
    await expect(approvePayment(u.id, p1.id)).rejects.toMatchObject({ status: 409 });
  });

  it("another user cannot approve or decline", async () => {
    const { m } = await setup();
    const other = await createTestUser();
    const p = (await pay(m, 50_000, "shady-giftcards")).body as Body;
    await expect(approvePayment(other.id, p.id)).rejects.toMatchObject({ status: 404 });
    await expect(declinePayment(other.id, p.id)).rejects.toMatchObject({ status: 404 });
    expect(await balanceOf(null, m.accountId)).toBe(B(1_000_000));
  });

  it("decline marks rejected and moves no money", async () => {
    const { u, m } = await setup();
    const p = (await pay(m, 50_000, "shady-giftcards")).body as Body;
    const d = await declinePayment(u.id, p.id);
    expect(d).toMatchObject({ status: "rejected", decisionReason: "rejected_by_user" });
    expect(await balanceOf(null, m.accountId)).toBe(B(1_000_000));
    await expect(approvePayment(u.id, p.id)).rejects.toMatchObject({ status: 409 });
    const [a] = await query("SELECT 1 FROM audit_events WHERE action = 'payment_rejected' AND subject = $1", [p.id]);
    expect(a).toBeTruthy();
  });

  it("revoking declines pending requests; approving one afterwards fails", async () => {
    const { u, m } = await setup();
    const p = (await pay(m, 50_000, "shady-giftcards")).body as Body;
    await revokeMandate(u.id, m.id);
    const [r] = await listPaymentRequests(u.id, { mandateId: m.id });
    expect(r).toMatchObject({ status: "declined", decisionReason: "mandate_closed" });
    await expect(approvePayment(u.id, p.id)).rejects.toMatchObject({ status: 409 });
  });

  it("approving after expiry declines instead of paying", async () => {
    const { u, m } = await setup();
    const p = (await pay(m, 50_000, "shady-giftcards")).body as Body;
    await query("UPDATE mandates SET expires_at = now() - interval '1 second' WHERE id = $1", [m.id]);
    const v = await approvePayment(u.id, p.id);
    expect(v.status).toBe("declined");
    expect(v.transactionId).toBeNull();
  });
});

describe("MCP endpoint", () => {
  it("rejects a bad key and pays through the pay tool", async () => {
    const u = await createTestUser();
    const funding = await fundingAccount(null);
    await tx((t) => post(t, { kind: "topup", legs: [{ accountId: funding, amount: B(-1_000_000) }, { accountId: u.walletId, amount: B(1_000_000) }] }));
    const created = await createMandate(u.id, {
      agentName: "MCP bot", purpose: "Test", budget: B(500_000), perPaymentLimit: B(100_000),
      allowedMerchants: ["skyfly-air"], allowRecurring: false, expiresAt: new Date(Date.now() + DAY),
    }, key());
    const apiKey = (created.body as { apiKey: string }).apiKey;
    const { POST } = await import("@/app/api/mcp/route");
    const rpc = async (body: unknown, auth = `Bearer ${apiKey}`) => {
      const res = await POST(new Request("http://localhost/api/mcp", {
        method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, ...(body as object) }),
        headers: { authorization: auth, "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" },
      }));
      const text = await res.text();
      const data = text.split("\n").find((l) => l.startsWith("data: "));
      return { status: res.status, msg: data ? JSON.parse(data.slice(6)) : null };
    };
    expect((await rpc({ method: "tools/list" }, "Bearer lsh_wrong")).status).toBe(401);
    const tools = await rpc({ method: "tools/list" });
    expect(tools.msg.result.tools.map((t: { name: string }) => t.name).sort()).toEqual(["get_mandate", "list_merchants", "pay"]);
    const paid = await rpc({ method: "tools/call", params: { name: "pay", arguments: { merchant_id: "skyfly-air", amount: "50000", description: "flight", idempotency_key: "mcp-test-0001" } } });
    expect(JSON.parse(paid.msg.result.content[0].text)).toMatchObject({ status: "completed", remainingBudget: "450000" });
    const pending = await rpc({ method: "tools/call", params: { name: "pay", arguments: { merchant_id: "staynow", amount: "50000", description: "hotel", idempotency_key: "mcp-test-0002" } } });
    expect(JSON.parse(pending.msg.result.content[0].text)).toMatchObject({ status: "pending_approval", decisionReason: "merchant_not_allowed" });
  });
});

describe("ledger invariants after all of the above", () => {
  it("hold", async () => {
    const { runInvariants } = await import("@/core/invariants");
    const res = await runInvariants();
    expect(res.filter((r) => !r.ok)).toEqual([]);
  });
});
