// nexxo-fp: 98b61c47
import { observe } from "@/lib/metrics";
// Double-entry, append-only, hash-chained ledger. All money movement goes through post().
import { randomUUID } from "node:crypto";
import { query, tx, type Tx } from "@/lib/db";
import { toMoney } from "@/lib/money";
import { canonicalJson, sha256Hex } from "@/lib/crypto";
import { idempotent } from "@/core/idempotency";

export type Leg = { accountId: string; amount: bigint }; // signed; + = money into account

export class LedgerError extends Error {
  constructor(public code: "insufficient_funds" | "unbalanced" | "invalid", message: string) {
    super(message);
    this.name = "LedgerError";
  }
}

const GENESIS = "0".repeat(64);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type HashInput = { seq: bigint; id: string; kind: string; memo: string; refId: string | null; createdAt: string; legs: Leg[] };

function sortLegs(legs: Leg[]): Leg[] {
  return [...legs].sort((a, b) =>
    a.accountId < b.accountId ? -1 : a.accountId > b.accountId ? 1 : a.amount < b.amount ? -1 : a.amount > b.amount ? 1 : 0);
}

export function txHash(prevHash: string, h: HashInput): string {
  return sha256Hex(prevHash + canonicalJson({ ...h, legs: sortLegs(h.legs).map((l) => ({ accountId: l.accountId, amount: l.amount })) }));
}

const iso = (v: unknown) => new Date(v as string | Date).toISOString();

/** Must be called inside tx(). Serialised by a global advisory lock so seq and the hash chain stay linear. */
export async function post(t: Tx, input: { kind: string; memo?: string; refId?: string; legs: Leg[] }): Promise<{ id: string; seq: bigint; hash: string }> {
  const { kind, legs } = input;
  const memo = input.memo ?? "";
  const refId = input.refId ?? null;
  if (!kind) throw new LedgerError("invalid", "kind is required");
  if (refId !== null && !UUID.test(refId)) throw new LedgerError("invalid", "refId must be a uuid");
  if (!Array.isArray(legs) || legs.length < 2) throw new LedgerError("invalid", "a transaction needs at least two legs");
  let sum = BigInt(0);
  for (const l of legs) {
    if (typeof l.amount !== "bigint" || l.amount === BigInt(0)) throw new LedgerError("invalid", "leg amounts must be non-zero bigint");
    if (typeof l.accountId !== "string" || !UUID.test(l.accountId)) throw new LedgerError("invalid", "leg accountId must be a uuid");
    sum += l.amount;
  }
  if (sum !== BigInt(0)) throw new LedgerError("unbalanced", `legs sum to ${sum}, not 0`);

  await t.query("SELECT pg_advisory_xact_lock(42)");

  const ids = [...new Set(legs.map((l) => l.accountId))];
  const accs = await t.query<{ id: string; kind: string; balance: unknown }>(
    `SELECT a.id, a.kind, coalesce((SELECT sum(e.amount) FROM ledger_entries e WHERE e.account_id = a.id), 0)::text AS balance
       FROM accounts a WHERE a.id = ANY($1::uuid[])`, [ids]);
  if (accs.length !== ids.length) throw new LedgerError("invalid", "unknown account");
  const net = new Map<string, bigint>();
  for (const l of legs) net.set(l.accountId, (net.get(l.accountId) ?? BigInt(0)) + l.amount);
  for (const a of accs) {
    if (a.kind === "funding") continue;
    if (toMoney(a.balance) + (net.get(a.id) ?? BigInt(0)) < BigInt(0)) {
      observe("ledger_insufficient_funds");
      throw new LedgerError("insufficient_funds", "insufficient funds");
    }
  }

  const [last] = await t.query<{ seq: unknown; hash: string }>(
    "SELECT t.seq::text AS seq, t.hash FROM ledger_transactions t ORDER BY t.seq DESC LIMIT 1");
  const seq = last ? toMoney(last.seq) + BigInt(1) : BigInt(1);
  const prevHash = last?.hash ?? GENESIS;
  const id = randomUUID();
  const createdAt = new Date().toISOString();
  const hash = txHash(prevHash, { seq, id, kind, memo, refId, createdAt, legs });

  await t.query(
    `INSERT INTO ledger_transactions (seq, id, kind, memo, ref_id, created_at, prev_hash, hash)
     VALUES ($1::bigint, $2::uuid, $3, $4, $5::uuid, $6::timestamptz, $7, $8)`,
    [seq.toString(), id, kind, memo, refId, createdAt, prevHash, hash]);
  await t.query(
    `INSERT INTO ledger_entries (transaction_id, account_id, amount)
     SELECT $1::uuid, x.a, x.m FROM unnest($2::uuid[], $3::bigint[]) AS x(a, m)`,
    [id, legs.map((l) => l.accountId), legs.map((l) => l.amount.toString())]);
  return { id, seq, hash };
}

export async function balanceOf(t: Tx | null, accountId: string): Promise<bigint> {
  const q = t ? t.query.bind(t) : query;
  const [r] = await q<{ b: unknown }>(
    "SELECT coalesce(sum(amount), 0)::text AS b FROM ledger_entries WHERE account_id = $1::uuid", [accountId]);
  return toMoney(r?.b);
}

export async function createAccount(t: Tx, a: { kind: "wallet" | "mandate"; userId: string; name: string }): Promise<string> {
  const [r] = await t.query<{ id: string }>(
    "INSERT INTO accounts (kind, user_id, name) VALUES ($1, $2::uuid, $3) RETURNING id", [a.kind, a.userId, a.name]);
  return r.id;
}

/** The user's wallet account id; created on first use (race-safe via a per-user advisory lock). */
export async function walletOf(t: Tx | null, userId: string): Promise<string> {
  const find = (q: Tx["query"]) => q<{ id: string }>(
    "SELECT id FROM accounts WHERE kind = 'wallet' AND user_id = $1::uuid ORDER BY created_at, id LIMIT 1", [userId]);
  const run = async (tt: Tx) => {
    const [w] = await find(tt.query.bind(tt));
    if (w) return w.id;
    await tt.query("SELECT pg_advisory_xact_lock(hashtext('wallet:' || $1))", [userId]);
    const [again] = await find(tt.query.bind(tt));
    return again ? again.id : createAccount(tt, { kind: "wallet", userId, name: "Wallet" });
  };
  if (t) return run(t);
  const [w] = await find(query);
  return w ? w.id : tx(run);
}

export async function fundingAccount(t: Tx | null): Promise<string> {
  const q = t ? t.query.bind(t) : query;
  const [f] = await q<{ id: string }>("SELECT id FROM accounts WHERE kind = 'funding' ORDER BY created_at, id LIMIT 1");
  if (f) return f.id;
  const ins = async (tt: Tx) => {
    await tt.query("SELECT pg_advisory_xact_lock(7001)");
    const [g] = await tt.query<{ id: string }>("SELECT id FROM accounts WHERE kind = 'funding' LIMIT 1");
    if (g) return g.id;
    const [n] = await tt.query<{ id: string }>("INSERT INTO accounts (kind, name) VALUES ('funding', 'Demo funding source') RETURNING id");
    return n.id;
  };
  return t ? ins(t) : tx(ins);
}

export async function history(accountIds: string[], limit = 100): Promise<Array<{ id: string; seq: string; kind: string; memo: string; refId: string | null; createdAt: string; hash: string; legs: Array<{ accountId: string; accountName: string; amount: string }> }>> {
  if (!accountIds.length) return [];
  const lim = Math.max(1, Math.min(500, Math.trunc(limit)));
  const txs = await query<{ id: string; seq: string; kind: string; memo: string; ref_id: string | null; created_at: unknown; hash: string }>(
    `SELECT t.id, t.seq::text AS seq, t.kind, t.memo, t.ref_id, t.created_at, t.hash
       FROM ledger_transactions t
      WHERE EXISTS (SELECT 1 FROM ledger_entries e WHERE e.transaction_id = t.id AND e.account_id = ANY($1::uuid[]))
      ORDER BY t.seq DESC LIMIT ${lim}`, [accountIds]);
  if (!txs.length) return [];
  const legs = await query<{ transaction_id: string; account_id: string; name: string; amount: string }>(
    `SELECT e.transaction_id, e.account_id, a.name, e.amount::text AS amount
       FROM ledger_entries e JOIN accounts a ON a.id = e.account_id
      WHERE e.transaction_id = ANY($1::uuid[]) ORDER BY e.id`, [txs.map((x) => x.id)]);
  const byTx = new Map<string, Array<{ accountId: string; accountName: string; amount: string }>>();
  for (const l of legs) {
    const arr = byTx.get(l.transaction_id) ?? [];
    arr.push({ accountId: l.account_id, accountName: l.name, amount: l.amount });
    byTx.set(l.transaction_id, arr);
  }
  return txs.map((x) => ({
    id: x.id, seq: x.seq, kind: x.kind, memo: x.memo, refId: x.ref_id, createdAt: iso(x.created_at), hash: x.hash,
    legs: byTx.get(x.id) ?? [],
  }));
}

/** Recompute every hash from the stored rows, in seq order. */
export async function verifyChain(): Promise<{ ok: boolean; checked: number; firstBadSeq: string | null }> {
  const txs = await query<{ seq: string; id: string; kind: string; memo: string; ref_id: string | null; created_at: unknown; prev_hash: string; hash: string }>(
    "SELECT t.seq::text AS seq, t.id, t.kind, t.memo, t.ref_id, t.created_at, t.prev_hash, t.hash FROM ledger_transactions t ORDER BY t.seq");
  const entries = await query<{ transaction_id: string; account_id: string; amount: string }>(
    "SELECT transaction_id, account_id, amount::text AS amount FROM ledger_entries");
  const legsByTx = new Map<string, Leg[]>();
  for (const e of entries) {
    const arr = legsByTx.get(e.transaction_id) ?? [];
    arr.push({ accountId: e.account_id, amount: toMoney(e.amount) });
    legsByTx.set(e.transaction_id, arr);
  }
  let prev = GENESIS;
  let expectSeq = BigInt(1);
  let checked = 0;
  for (const r of txs) {
    const seq = toMoney(r.seq);
    const want = txHash(prev, { seq, id: r.id, kind: r.kind, memo: r.memo, refId: r.ref_id, createdAt: iso(r.created_at), legs: legsByTx.get(r.id) ?? [] });
    if (seq !== expectSeq || r.prev_hash !== prev || r.hash !== want) return { ok: false, checked, firstBadSeq: r.seq };
    checked++;
    prev = r.hash;
    expectSeq++;
  }
  return { ok: true, checked, firstBadSeq: null };
}

export const MAX_TOPUP = BigInt(50_000_000);

/** Demo funding: funding -> wallet, under an idempotency key. Shared by /api/wallet/topup and /api/demo/chaos. */
export async function topupWallet(userId: string, amount: bigint, key: string) {
  return idempotent(`user:${userId}`, key, { op: "wallet_topup", amount: amount.toString() }, async (t) => {
    const wallet = await walletOf(t, userId);
    const funding = await fundingAccount(t);
    const r = await post(t, { kind: "topup", memo: "Demo top-up", legs: [{ accountId: funding, amount: -amount }, { accountId: wallet, amount }] });
    return { status: 200, body: { transactionId: r.id, seq: r.seq.toString(), amount: amount.toString(), walletBalance: (await balanceOf(t, wallet)).toString() } };
  });
}
