// nexxo-fp: ec8f9ec8
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { query } from "@/lib/db";
import { idempotent, readIdempotencyKey } from "@/core/idempotency";
import { balanceOf, fundingAccount, post, topupWallet } from "@/core/ledger";
import { closeDb, createTestUser, resetDb } from "./helpers";

beforeAll(resetDb);
afterAll(closeDb);

describe("idempotent()", () => {
  it("50 concurrent identical requests: fn runs once, 49 replay the same response", async () => {
    const u = await createTestUser();
    let runs = 0;
    const results = await Promise.all(Array.from({ length: 50 }, () =>
      idempotent(`user:${u.id}`, "key-concurrent-1", { amount: "1000" }, async (t) => {
        runs++;
        const f = await fundingAccount(t);
        const r = await post(t, { kind: "topup", legs: [{ accountId: f, amount: BigInt(-1000) }, { accountId: u.walletId, amount: BigInt(1000) }] });
        return { status: 200, body: { tx: r.id } };
      })));
    expect(runs).toBe(1);
    expect(results.filter((r) => !r.replayed)).toHaveLength(1);
    expect(results.filter((r) => r.replayed)).toHaveLength(49);
    expect(new Set(results.map((r) => JSON.stringify(r.body))).size).toBe(1);
    expect(await balanceOf(null, u.walletId)).toBe(BigInt(1000));
  });

  it("topupWallet under one key applies exactly once (chaos route logic)", async () => {
    const u = await createTestUser();
    const results = await Promise.all(Array.from({ length: 50 }, () => topupWallet(u.id, BigInt(1000), "chaos_key_abc")));
    expect(results.filter((r) => !r.replayed && r.status === 200)).toHaveLength(1);
    expect(await balanceOf(null, u.walletId)).toBe(BigInt(1000));
  });

  it("same key with a different body -> 422 idempotency_key_reused", async () => {
    const u = await createTestUser();
    const fn = async () => ({ status: 200, body: { ok: true } });
    const a = await idempotent(`user:${u.id}`, "key-reuse-1", { amount: "1" }, fn);
    expect(a).toMatchObject({ status: 200, replayed: false });
    const b = await idempotent(`user:${u.id}`, "key-reuse-1", { amount: "2" }, fn);
    expect(b.status).toBe(422);
    expect(b.body).toMatchObject({ error: { code: "idempotency_key_reused" } });
    // body key order does not matter
    const c = await idempotent(`user:${u.id}`, "key-reuse-2", { a: 1, b: 2 }, fn);
    const d = await idempotent(`user:${u.id}`, "key-reuse-2", { b: 2, a: 1 }, fn);
    expect(c.replayed).toBe(false);
    expect(d.replayed).toBe(true);
  });

  it("keys are scoped", async () => {
    let runs = 0;
    const fn = async () => ({ status: 200, body: { n: ++runs } });
    await idempotent("user:a", "same-key-x", {}, fn);
    await idempotent("user:b", "same-key-x", {}, fn);
    expect(runs).toBe(2);
  });

  it("4xx business errors are stored and replayed without re-running", async () => {
    const u = await createTestUser();
    let runs = 0;
    const fn = async () => { runs++; return { status: 402, body: { error: { code: "insufficient_funds", message: "no" } } }; };
    const a = await idempotent(`user:${u.id}`, "key-business-1", { x: 1 }, fn);
    const b = await idempotent(`user:${u.id}`, "key-business-1", { x: 1 }, fn);
    expect(runs).toBe(1);
    expect(a).toMatchObject({ status: 402, replayed: false });
    expect(b).toMatchObject({ status: 402, replayed: true, body: { error: { code: "insufficient_funds" } } });
  });

  it("an unexpected exception rolls back and frees the key", async () => {
    const u = await createTestUser();
    await expect(idempotent(`user:${u.id}`, "key-crash-1", {}, async (t) => {
      const f = await fundingAccount(t);
      await post(t, { kind: "topup", legs: [{ accountId: f, amount: BigInt(-5) }, { accountId: u.walletId, amount: BigInt(5) }] });
      throw new Error("boom");
    })).rejects.toThrow("boom");
    expect(await balanceOf(null, u.walletId)).toBe(BigInt(0));
    expect(await query("SELECT 1 FROM idempotency_keys WHERE key = 'key-crash-1'")).toHaveLength(0);
    const ok = await idempotent(`user:${u.id}`, "key-crash-1", {}, async () => ({ status: 200, body: { ok: true } }));
    expect(ok).toMatchObject({ status: 200, replayed: false });
  });

  it("5xx results are not stored", async () => {
    let runs = 0;
    const fn = async () => ({ status: 503, body: { n: ++runs } });
    await idempotent("user:z", "key-5xx-001", {}, fn);
    const b = await idempotent("user:z", "key-5xx-001", {}, fn);
    expect(runs).toBe(2);
    expect(b.replayed).toBe(false);
  });

  it("bigint in a response body is stored as a string", async () => {
    const r = await idempotent("user:y", "key-bigint-1", {}, async () => ({ status: 200, body: { amount: BigInt(123) } }));
    expect(r.body).toEqual({ amount: "123" });
  });
});

describe("readIdempotencyKey", () => {
  const req = (k?: string) => new Request("http://x/", { headers: k === undefined ? {} : { "Idempotency-Key": k } });
  it("accepts 8..128 safe chars only", () => {
    expect(readIdempotencyKey(req())).toBeNull();
    expect(readIdempotencyKey(req("short"))).toBeNull();
    expect(readIdempotencyKey(req("has space 123"))).toBeNull();
    expect(readIdempotencyKey(req("a".repeat(129)))).toBeNull();
    expect(readIdempotencyKey(req("abc_DEF-123"))).toBe("abc_DEF-123");
  });
});
