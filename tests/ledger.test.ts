// nexxo-fp: 74e9c2a9
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fc from "fast-check";
import { query, tx } from "@/lib/db";
import { balanceOf, fundingAccount, history, LedgerError, post, verifyChain, walletOf } from "@/core/ledger";
import { closeDb, createTestUser, resetDb } from "./helpers";

beforeAll(resetDb);
afterAll(closeDb);

const big = (n: number) => BigInt(n);

async function globalSum() {
  const [r] = await query<{ s: string }>("SELECT coalesce(sum(amount),0)::text AS s FROM ledger_entries");
  return BigInt(r.s);
}
async function negatives() {
  const r = await query(
    `SELECT a.id FROM accounts a JOIN ledger_entries e ON e.account_id = a.id
      WHERE a.kind <> 'funding' GROUP BY a.id HAVING sum(e.amount) < 0`);
  return r.length;
}
async function fund(walletId: string, amount: bigint) {
  return tx(async (t) => post(t, { kind: "topup", legs: [{ accountId: await fundingAccount(t), amount: -amount }, { accountId: walletId, amount }] }));
}

describe("post()", () => {
  it("posts a balanced transaction, chains hashes, and updates balances", async () => {
    const u = await createTestUser();
    const a = await fund(u.walletId, big(5000));
    const b = await fund(u.walletId, big(2500));
    expect(b.seq).toBe(a.seq + big(1));
    expect(await balanceOf(null, u.walletId)).toBe(big(7500));
    const [row] = await query<{ prev_hash: string }>("SELECT prev_hash FROM ledger_transactions WHERE id = $1", [b.id]);
    expect(row.prev_hash).toBe(a.hash);
    expect(await verifyChain()).toMatchObject({ ok: true, firstBadSeq: null });
  });

  it("rejects bad input with LedgerError codes", async () => {
    const u = await createTestUser();
    const f = await fundingAccount(null);
    const run = (legs: { accountId: string; amount: bigint }[]) => tx((t) => post(t, { kind: "x", legs }));
    await expect(run([{ accountId: u.walletId, amount: big(1) }])).rejects.toMatchObject({ code: "invalid" });
    await expect(run([{ accountId: f, amount: big(-1) }, { accountId: u.walletId, amount: big(2) }])).rejects.toMatchObject({ code: "unbalanced" });
    await expect(run([{ accountId: f, amount: big(0) }, { accountId: u.walletId, amount: big(0) }])).rejects.toMatchObject({ code: "invalid" });
    await expect(run([{ accountId: f, amount: big(-1) }, { accountId: "00000000-0000-0000-0000-000000000000", amount: big(1) }])).rejects.toMatchObject({ code: "invalid" });
    const err = await run([{ accountId: u.walletId, amount: big(-1) }, { accountId: f, amount: big(1) }]).catch((e) => e);
    expect(err).toBeInstanceOf(LedgerError);
    expect(err.code).toBe("insufficient_funds");
  });

  it("walletOf finds or lazily creates exactly one wallet", async () => {
    const u = await createTestUser();
    expect(await walletOf(null, u.id)).toBe(u.walletId);
    const [n] = await query<{ id: string }>("INSERT INTO users (email) VALUES ('nowallet@test.local') RETURNING id");
    const ids = await Promise.all(Array.from({ length: 5 }, () => walletOf(null, n.id)));
    expect(new Set(ids).size).toBe(1);
  });

  it("history returns newest first with named legs", async () => {
    const u = await createTestUser();
    await fund(u.walletId, big(100));
    await fund(u.walletId, big(200));
    const h = await history([u.walletId]);
    expect(h).toHaveLength(2);
    expect(BigInt(h[0].seq)).toBeGreaterThan(BigInt(h[1].seq));
    expect(h[0].legs.find((l) => l.accountId === u.walletId)?.amount).toBe("200");
    expect(h[0].legs.every((l) => l.accountName.length > 0)).toBe(true);
  });
});

describe("property: random transfers keep the books", () => {
  it("global sum 0, no negative non-funding balance, chain verifies", async () => {
    const users = await Promise.all(Array.from({ length: 4 }, () => createTestUser()));
    const funding = await fundingAccount(null);
    const accounts = [funding, ...users.map((u) => u.walletId)];
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.record({ from: fc.nat(accounts.length - 1), to: fc.nat(accounts.length - 1), amount: fc.bigInt({ min: big(1), max: big(1_000_000) }) }), { minLength: 1, maxLength: 15 }),
        async (ops) => {
          for (const op of ops) {
            if (op.from === op.to) continue;
            const from = accounts[op.from], to = accounts[op.to];
            const before = await balanceOf(null, from);
            try {
              await tx((t) => post(t, { kind: "transfer", legs: [{ accountId: from, amount: -op.amount }, { accountId: to, amount: op.amount }] }));
              expect(from === funding || before >= op.amount).toBe(true);
            } catch (e) {
              expect((e as LedgerError).code).toBe("insufficient_funds");
              expect(from !== funding && before < op.amount).toBe(true);
            }
          }
          expect(await globalSum()).toBe(big(0));
          expect(await negatives()).toBe(0);
          expect((await verifyChain()).ok).toBe(true);
        }),
      { numRuns: 25 });
  });
});

describe("concurrency", () => {
  it("30 concurrent conflicting transfers never overdraw one account", async () => {
    const src = await createTestUser();
    const sinks = await Promise.all(Array.from({ length: 3 }, () => createTestUser()));
    await fund(src.walletId, big(10_000));
    const sumBefore = await globalSum();
    const results = await Promise.allSettled(Array.from({ length: 30 }, (_, i) =>
      tx((t) => post(t, { kind: "transfer", legs: [{ accountId: src.walletId, amount: big(-1000) }, { accountId: sinks[i % 3].walletId, amount: big(1000) }] }))));
    const ok = results.filter((r) => r.status === "fulfilled").length;
    const rejected = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(ok).toBe(10);
    expect(rejected.every((r) => r.reason.code === "insufficient_funds")).toBe(true);
    expect(await balanceOf(null, src.walletId)).toBe(big(0));
    expect(await globalSum()).toBe(sumBefore);
    expect(await negatives()).toBe(0);
    expect((await verifyChain()).ok).toBe(true);
  });
});

describe("database guards", () => {
  it("UPDATE and DELETE on ledger tables fail", async () => {
    const u = await createTestUser();
    await fund(u.walletId, big(10));
    await expect(query("UPDATE ledger_entries SET amount = amount + 1")).rejects.toThrow(/append-only/);
    await expect(query("DELETE FROM ledger_entries")).rejects.toThrow(/append-only/);
    await expect(query("UPDATE ledger_transactions SET memo = 'x'")).rejects.toThrow(/append-only/);
    await expect(query("DELETE FROM ledger_transactions")).rejects.toThrow(/append-only/);
  });

  it("an unbalanced transaction inserted via raw SQL fails at commit", async () => {
    const u = await createTestUser();
    const before = await query("SELECT 1 FROM ledger_entries");
    await expect(tx(async (t) => {
      const [{ id }] = await t.query<{ id: string }>(
        `INSERT INTO ledger_transactions (seq, kind, created_at, prev_hash, hash)
         VALUES (999999, 'hack', now(), 'x', 'y') RETURNING id`);
      await t.query("INSERT INTO ledger_entries (transaction_id, account_id, amount) VALUES ($1, $2, 1000000)", [id, u.walletId]);
    })).rejects.toThrow(/unbalanced/);
    expect((await query("SELECT 1 FROM ledger_entries")).length).toBe(before.length);
    expect(await balanceOf(null, u.walletId)).toBe(big(0));
  });

  it("raw SQL that overdraws a wallet fails at commit", async () => {
    const u = await createTestUser();
    const f = await fundingAccount(null);
    await expect(tx(async (t) => {
      const [{ id }] = await t.query<{ id: string }>(
        `INSERT INTO ledger_transactions (seq, kind, created_at, prev_hash, hash)
         VALUES (999998, 'hack', now(), 'x', 'y') RETURNING id`);
      await t.query("INSERT INTO ledger_entries (transaction_id, account_id, amount) VALUES ($1, $2, -500), ($1, $3, 500)", [id, u.walletId, f]);
    })).rejects.toThrow(/negative/);
  });
});

describe("tamper detection", () => {
  it("verifyChain reports the first tampered seq", async () => {
    const u = await createTestUser();
    await fund(u.walletId, big(1));
    const target = await fund(u.walletId, big(2));
    await fund(u.walletId, big(3));
    expect((await verifyChain()).ok).toBe(true);
    await query("ALTER TABLE ledger_transactions DISABLE TRIGGER ledger_tx_append_only");
    try {
      await query("UPDATE ledger_transactions SET memo = 'rewritten history' WHERE id = $1", [target.id]);
    } finally {
      await query("ALTER TABLE ledger_transactions ENABLE TRIGGER ledger_tx_append_only");
    }
    const v = await verifyChain();
    expect(v.ok).toBe(false);
    expect(v.firstBadSeq).toBe(target.seq.toString());
    expect(v.checked).toBe(Number(target.seq) - 1);
  });

  it("tampering with an amount is also detected", async () => {
    await resetDb();
    const u = await createTestUser();
    const a = await fund(u.walletId, big(50));
    await query("ALTER TABLE ledger_entries DISABLE TRIGGER ledger_entries_append_only");
    try {
      await query("UPDATE ledger_entries SET amount = amount * 2 WHERE transaction_id = $1", [a.id]);
    } finally {
      await query("ALTER TABLE ledger_entries ENABLE TRIGGER ledger_entries_append_only");
    }
    expect(await verifyChain()).toMatchObject({ ok: false, firstBadSeq: "1" });
    await resetDb();
  });
});
