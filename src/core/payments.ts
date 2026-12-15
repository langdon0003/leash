// nexxo-fp: aa6b40d8
import { observe } from "@/lib/metrics";
// Agent payment requests: policy decision, ledger posting, human approval.
import { randomUUID } from "node:crypto";
import { query, tx, type Tx } from "@/lib/db";
import { toMoney } from "@/lib/money";
import { balanceOf, post } from "@/core/ledger";
import { idempotent } from "@/core/idempotency";
import { audit, expireIfDue, HttpError, loadMandate, type MandateRow } from "@/core/mandates";

export type PaymentStatus = "completed" | "pending_approval" | "rejected" | "declined";
export type DecisionReason =
  | "within_policy" | "mandate_inactive" | "insufficient_budget" | "merchant_not_allowed"
  | "over_per_payment_limit" | "recurring_not_allowed" | "approved_by_user" | "rejected_by_user" | "mandate_closed";

export type PaymentRequestView = {
  id: string; mandateId: string; agentName: string; merchantId: string; merchantName: string;
  amount: string; description: string; recurring: boolean; status: PaymentStatus; decisionReason: string;
  transactionId: string | null; createdAt: string; decidedAt: string | null;
};

export type PaymentInput = { merchantId: string; amount: bigint; description: string; recurring: boolean };

const HTTP_FOR: Record<PaymentStatus, number> = { completed: 201, pending_approval: 202, declined: 402, rejected: 402 };

const MESSAGES: Record<string, string> = {
  within_policy: "Paid.",
  mandate_inactive: "This mandate is revoked or expired. No payments are possible.",
  insufficient_budget: "Amount exceeds the remaining budget. Not paid.",
  merchant_not_allowed: "Merchant is not on the allow-list. Waiting for the human to approve.",
  over_per_payment_limit: "Amount is over the per-payment limit. Waiting for the human to approve.",
  recurring_not_allowed: "Recurring payments are not allowed by this mandate. Waiting for the human to approve.",
};

/** Pure policy, in the order fixed by docs/CONTRACTS.md. */
export function decide(m: MandateRow, remaining: bigint, p: PaymentInput, now = Date.now()): { status: PaymentStatus; reason: DecisionReason } {
  if (m.status !== "active" || m.expiresAt.getTime() <= now) return { status: "declined", reason: "mandate_inactive" };
  if (p.amount > remaining) return { status: "declined", reason: "insufficient_budget" };
  if (!m.allowedMerchants.includes(p.merchantId)) return { status: "pending_approval", reason: "merchant_not_allowed" };
  if (p.amount > m.perPaymentLimit) return { status: "pending_approval", reason: "over_per_payment_limit" };
  if (p.recurring && !m.allowRecurring) return { status: "pending_approval", reason: "recurring_not_allowed" };
  return { status: "completed", reason: "within_policy" };
}

const err = (status: number, code: string, message: string) => ({ status, body: { error: { code, message } }, replayed: false });

async function merchantAccount(t: Tx | null, id: string): Promise<{ accountId: string; name: string } | null> {
  const q = t ? t.query.bind(t) : query;
  const [r] = await q<{ account_id: string; name: string }>("SELECT account_id, name FROM merchants WHERE id = $1", [id]);
  return r ? { accountId: r.account_id, name: r.name } : null;
}

async function payOut(t: Tx, m: MandateRow, requestId: string, merchantId: string, amount: bigint, description: string) {
  const merchant = await merchantAccount(t, merchantId);
  if (!merchant) throw new HttpError(400, "unknown_merchant", "Unknown merchant");
  const r = await post(t, {
    kind: "agent_payment", refId: requestId, memo: `${m.agentName} -> ${merchant.name}: ${description}`.slice(0, 300),
    legs: [{ accountId: m.accountId, amount: -amount }, { accountId: merchant.accountId, amount }],
  });
  return r.id;
}

export async function requestPayment(mandate: MandateRow, input: PaymentInput, idemKey: string): Promise<{ status: number; body: unknown; replayed: boolean }> {
  const description = typeof input.description === "string" ? input.description.trim() : "";
  if (description.length < 1 || description.length > 200) return err(400, "invalid_request", "description must be 1-200 characters");
  if (typeof input.amount !== "bigint" || input.amount <= BigInt(0)) return err(400, "invalid_amount", "amount must be a positive VND integer");
  if (typeof input.recurring !== "boolean") return err(400, "invalid_request", "recurring must be a boolean");
  if (!(await merchantAccount(null, input.merchantId)))
    return err(400, "unknown_merchant", `Unknown merchant "${input.merchantId}". Call list_merchants / GET /api/v1/merchants.`);

  const p: PaymentInput = { merchantId: input.merchantId, amount: input.amount, description, recurring: input.recurring };
  const result = await idempotent(`agent:${mandate.id}`, idemKey, p, async (t) => {
    // Row lock serialises every decision on this mandate: the remaining budget we read stays true until COMMIT.
    let m = await loadMandate(t, mandate.id, true);
    if (!m) return { status: 404, body: { error: { code: "not_found", message: "Mandate not found" } } };
    m = await expireIfDue(t, m);
    let remaining = await balanceOf(t, m.accountId);
    const { status, reason } = decide(m, remaining, p);
    const id = randomUUID();
    let txId: string | null = null;
    if (status === "completed") {
      txId = await payOut(t, m, id, p.merchantId, p.amount, description);
      remaining -= p.amount;
    }
    await t.query(
      `INSERT INTO payment_requests (id, mandate_id, merchant_id, amount, description, recurring, status, decision_reason, transaction_id, decided_at)
       VALUES ($1::uuid, $2::uuid, $3, $4::bigint, $5, $6, $7, $8, $9::uuid, CASE WHEN $7 = 'pending_approval' THEN NULL ELSE now() END)`,
      [id, m.id, p.merchantId, p.amount.toString(), description, p.recurring, status, reason, txId]);
    await audit(t, `agent:${m.id}`, `payment_${status}`, id, { amount: p.amount.toString(), merchantId: p.merchantId, reason });
    return {
      status: HTTP_FOR[status],
      body: {
        id, status, decisionReason: reason, amount: p.amount.toString(), merchantId: p.merchantId,
        remainingBudget: remaining.toString(), message: MESSAGES[reason] ?? reason,
      },
    };
  });
  if (!result.replayed && [201, 202, 402].includes(result.status)) {
    observe("payments_created");
    if (result.status === 201) {
      observe("payments_auto_approved");
      observe("payments_completed");
    } else {
      observe(result.status === 202 ? "payments_pending_approval" : "payments_declined");
    }
  }
  return result;
}

const VIEW_SQL = `SELECT r.id, r.mandate_id, m.agent_name, r.merchant_id, mc.name AS merchant_name, r.amount::text AS amount,
    r.description, r.recurring, r.status, r.decision_reason, r.transaction_id, r.created_at, r.decided_at
  FROM payment_requests r JOIN mandates m ON m.id = r.mandate_id JOIN merchants mc ON mc.id = r.merchant_id`;

function viewOf(r: Record<string, unknown>): PaymentRequestView {
  return {
    id: String(r.id), mandateId: String(r.mandate_id), agentName: String(r.agent_name), merchantId: String(r.merchant_id),
    merchantName: String(r.merchant_name), amount: toMoney(r.amount).toString(), description: String(r.description),
    recurring: Boolean(r.recurring), status: r.status as PaymentStatus, decisionReason: String(r.decision_reason),
    transactionId: r.transaction_id ? String(r.transaction_id) : null,
    createdAt: new Date(r.created_at as string).toISOString(),
    decidedAt: r.decided_at ? new Date(r.decided_at as string).toISOString() : null,
  };
}

async function loadView(t: Tx | null, id: string) {
  const q = t ? t.query.bind(t) : query;
  const [r] = await q<Record<string, unknown>>(`${VIEW_SQL} WHERE r.id = $1::uuid`, [id]);
  return r ? viewOf(r) : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function listPaymentRequests(userId: string, f: { status?: string; mandateId?: string } = {}): Promise<PaymentRequestView[]> {
  const params: unknown[] = [userId];
  let where = "m.user_id = $1::uuid";
  if (f.status) { params.push(f.status); where += ` AND r.status = $${params.length}`; }
  if (f.mandateId) {
    if (!UUID.test(f.mandateId)) return [];
    params.push(f.mandateId); where += ` AND r.mandate_id = $${params.length}::uuid`;
  }
  const rows = await query<Record<string, unknown>>(`${VIEW_SQL} WHERE ${where} ORDER BY r.created_at DESC LIMIT 200`, params);
  return rows.map(viewOf);
}

/** For the agent API: one request, only if it belongs to this mandate. */
export async function paymentForMandate(mandateId: string, requestId: string): Promise<PaymentRequestView | null> {
  if (!UUID.test(requestId)) return null;
  const v = await loadView(null, requestId);
  return v && v.mandateId === mandateId ? v : null;
}

/** Locks mandate then request (same order as revoke, so no deadlock). Returns both, owned by userId and pending. */
async function lockPending(t: Tx, userId: string, requestId: string) {
  if (!UUID.test(requestId)) throw new HttpError(404, "not_found", "Payment request not found");
  const [pre] = await t.query<{ mandate_id: string }>("SELECT mandate_id FROM payment_requests WHERE id = $1::uuid", [requestId]);
  if (!pre) throw new HttpError(404, "not_found", "Payment request not found");
  const m = await loadMandate(t, pre.mandate_id, true);
  if (!m || m.userId !== userId) throw new HttpError(404, "not_found", "Payment request not found");
  const [r] = await t.query<{ status: string; amount: string; merchant_id: string; description: string }>(
    "SELECT status, amount::text AS amount, merchant_id, description FROM payment_requests WHERE id = $1::uuid FOR UPDATE", [requestId]);
  if (r.status !== "pending_approval") throw new HttpError(409, "not_pending", `This request is already ${r.status}`);
  return { m, r: { ...r, amount: toMoney(r.amount) } };
}

/**
 * Call only after verifyStepUp succeeded. Re-checks the mandate and its remaining budget at approval time:
 * if the mandate closed or the money is no longer there, the request is declined instead of paid.
 */
export async function approvePayment(userId: string, requestId: string): Promise<PaymentRequestView> {
  const result = await tx(async (t) => {
    const locked = await lockPending(t, userId, requestId);
    const m = await expireIfDue(t, locked.m);
    const { r } = locked;
    // closeMandate (via expiry) already declines pending requests; re-read status in that case.
    if (m.status !== "active") {
      await t.query(`UPDATE payment_requests SET status = 'declined', decision_reason = 'mandate_inactive', decided_at = now(), decided_by = $2::uuid
                      WHERE id = $1::uuid AND status = 'pending_approval'`, [requestId, userId]);
    } else if ((await balanceOf(t, m.accountId)) < r.amount) {
      await t.query(`UPDATE payment_requests SET status = 'declined', decision_reason = 'insufficient_budget', decided_at = now(), decided_by = $2::uuid
                      WHERE id = $1::uuid`, [requestId, userId]);
    } else {
      const txId = await payOut(t, m, requestId, r.merchant_id, r.amount, r.description);
      await t.query(`UPDATE payment_requests SET status = 'completed', decision_reason = 'approved_by_user', transaction_id = $3::uuid,
                       decided_at = now(), decided_by = $2::uuid WHERE id = $1::uuid`, [requestId, userId, txId]);
    }
    const v = (await loadView(t, requestId))!;
    await audit(t, `user:${userId}`, v.status === "completed" ? "payment_approved" : "payment_approval_failed", requestId,
      { amount: v.amount, merchantId: v.merchantId, reason: v.decisionReason });
    return v;
  });
  observe(result.status === "completed" ? "payments_completed" : "payments_declined");
  return result;
}

export async function declinePayment(userId: string, requestId: string): Promise<PaymentRequestView> {
  const result = await tx(async (t) => {
    await lockPending(t, userId, requestId);
    await t.query(`UPDATE payment_requests SET status = 'rejected', decision_reason = 'rejected_by_user', decided_at = now(), decided_by = $2::uuid
                    WHERE id = $1::uuid`, [requestId, userId]);
    const v = (await loadView(t, requestId))!;
    await audit(t, `user:${userId}`, "payment_rejected", requestId, { amount: v.amount, merchantId: v.merchantId });
    return v;
  });
  observe("payments_declined");
  return result;
}

/** Ensures the request exists, is the user's, and still pending (before issuing a passkey challenge). */
export async function assertPendingForUser(userId: string, requestId: string): Promise<void> {
  await tx((t) => lockPending(t, userId, requestId));
}
