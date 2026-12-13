// nexxo-fp: f24bba6d
// Live accounting checks, run on demand (GET /api/invariants) and in tests.
import { query } from "@/lib/db";
import { verifyChain } from "@/core/ledger";

type Check = { name: string; ok: boolean; detail: string };

export async function runInvariants(): Promise<Check[]> {
  const out: Check[] = [];

  const [total] = await query<{ s: string; n: string }>(
    "SELECT coalesce(sum(amount), 0)::text AS s, count(*)::text AS n FROM ledger_entries");
  out.push({ name: "ledger_sums_to_zero", ok: total.s === "0", detail: `sum of ${total.n} entries = ${total.s}` });

  const bad = await query<{ seq: string; s: string; n: string }>(
    `SELECT t.seq::text AS seq, coalesce(sum(e.amount), 0)::text AS s, count(e.id)::text AS n
       FROM ledger_transactions t LEFT JOIN ledger_entries e ON e.transaction_id = t.id
      GROUP BY t.seq HAVING coalesce(sum(e.amount), 0) <> 0 OR count(e.id) < 2 ORDER BY t.seq LIMIT 5`);
  const [txCount] = await query<{ n: string }>("SELECT count(*)::text AS n FROM ledger_transactions");
  out.push({
    name: "every_transaction_balances", ok: bad.length === 0,
    detail: bad.length ? `unbalanced: ${bad.map((b) => `seq ${b.seq} (sum ${b.s}, ${b.n} legs)`).join(", ")}` : `${txCount.n} transactions, all sum to 0`,
  });

  const neg = await query<{ id: string; kind: string; b: string }>(
    `SELECT a.id, a.kind, sum(e.amount)::text AS b FROM accounts a JOIN ledger_entries e ON e.account_id = a.id
      WHERE a.kind <> 'funding' GROUP BY a.id, a.kind HAVING sum(e.amount) < 0 LIMIT 5`);
  out.push({
    name: "no_negative_balances", ok: neg.length === 0,
    detail: neg.length ? `negative: ${neg.map((n) => `${n.kind} ${n.id} = ${n.b}`).join(", ")}` : "no wallet, mandate or merchant account is below 0",
  });

  const chain = await verifyChain();
  out.push({
    name: "hash_chain_verifies", ok: chain.ok,
    detail: chain.ok ? `${chain.checked} transactions re-hashed, chain intact` : `chain breaks at seq ${chain.firstBadSeq} (${chain.checked} ok before it)`,
  });

  // balance = budget - completed payments - released
  const mand = await query<{ id: string; budget: string; paid: string; released: string; balance: string }>(
    `SELECT m.id, m.budget::text AS budget,
            coalesce((SELECT sum(p.amount) FROM payment_requests p WHERE p.mandate_id = m.id AND p.status = 'completed'), 0)::text AS paid,
            coalesce((SELECT -sum(e.amount) FROM ledger_entries e JOIN ledger_transactions t ON t.id = e.transaction_id
                       WHERE e.account_id = m.account_id AND t.kind = 'mandate_release'), 0)::text AS released,
            coalesce((SELECT sum(e.amount) FROM ledger_entries e WHERE e.account_id = m.account_id), 0)::text AS balance
       FROM mandates m`);
  const off = mand.filter((m) => BigInt(m.balance) !== BigInt(m.budget) - BigInt(m.paid) - BigInt(m.released));
  out.push({
    name: "mandate_balances_match_policy", ok: off.length === 0,
    detail: off.length
      ? `mismatch: ${off.slice(0, 5).map((m) => `mandate ${m.id} balance ${m.balance} != ${m.budget} - ${m.paid} - ${m.released}`).join(", ")}`
      : `${mand.length} mandates: balance = budget - completed payments - released`,
  });

  const orphan = await query<{ id: string }>(
    `SELECT p.id FROM payment_requests p LEFT JOIN ledger_transactions t ON t.id = p.transaction_id
      WHERE p.status = 'completed' AND t.id IS NULL LIMIT 5`);
  const dup = await query<{ transaction_id: string }>(
    `SELECT transaction_id FROM payment_requests WHERE transaction_id IS NOT NULL
      GROUP BY transaction_id HAVING count(*) > 1 LIMIT 5`);
  const [paidCount] = await query<{ n: string }>("SELECT count(*)::text AS n FROM payment_requests WHERE status = 'completed'");
  const okPay = orphan.length === 0 && dup.length === 0;
  out.push({
    name: "completed_payments_have_one_ledger_tx", ok: okPay,
    detail: okPay
      ? `${paidCount.n} completed payments, each with exactly one ledger transaction`
      : [orphan.length ? `no ledger tx: ${orphan.map((o) => o.id).join(", ")}` : "", dup.length ? `shared ledger tx: ${dup.map((d) => d.transaction_id).join(", ")}` : ""].filter(Boolean).join("; "),
  });

  return out;
}
