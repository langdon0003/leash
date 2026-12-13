// nexxo-fp: 6d3d391b
// Spending mandates. Creating one moves the budget wallet -> a dedicated mandate ledger account,
// so an agent can never spend more than the budget: the ledger refuses to take that account below zero.
import { query, tx, type Tx } from "@/lib/db";
import { toMoney } from "@/lib/money";
import { randomToken, sha256Hex } from "@/lib/crypto";
import { balanceOf, createAccount, post, walletOf } from "@/core/ledger";
import { idempotent } from "@/core/idempotency";

const ZERO = BigInt(0);
const MAX_DAYS = 90;
export const API_KEY_RE = /^lsh_[A-Za-z0-9_-]{43}$/; // "lsh_" + 32 random bytes, base64url

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

export type MandateInput = {
  agentName: string; purpose: string; budget: bigint; perPaymentLimit: bigint;
  allowedMerchants: string[]; allowRecurring: boolean; expiresAt: Date;
};

export type MandateRow = {
  id: string; userId: string; agentName: string; purpose: string; accountId: string;
  budget: bigint; perPaymentLimit: bigint; allowedMerchants: string[]; allowRecurring: boolean;
  expiresAt: Date; status: "active" | "revoked" | "expired"; apiKeyPrefix: string;
  createdAt: Date; closedAt: Date | null;
};

export type MandateView = {
  id: string; agentName: string; purpose: string; status: MandateRow["status"];
  budget: string; perPaymentLimit: string; remainingBudget: string; spent: string; pendingApprovals: number;
  allowedMerchants: string[]; allowRecurring: boolean; expiresAt: string;
  apiKeyPrefix: string; createdAt: string; closedAt: string | null;
};

const COLS = `id, user_id, agent_name, purpose, account_id, budget::text, per_payment_limit::text, allowed_merchants,
  allow_recurring, expires_at, status, api_key_prefix, created_at, closed_at`;

type Raw = Record<string, unknown>;
const date = (v: unknown) => new Date(v as string | Date);

export function rowOf(r: Raw): MandateRow {
  return {
    id: String(r.id), userId: String(r.user_id), agentName: String(r.agent_name), purpose: String(r.purpose),
    accountId: String(r.account_id), budget: toMoney(r.budget), perPaymentLimit: toMoney(r.per_payment_limit),
    allowedMerchants: (r.allowed_merchants as string[]) ?? [], allowRecurring: Boolean(r.allow_recurring),
    expiresAt: date(r.expires_at), status: r.status as MandateRow["status"], apiKeyPrefix: String(r.api_key_prefix),
    createdAt: date(r.created_at), closedAt: r.closed_at ? date(r.closed_at) : null,
  };
}

/** Load a mandate; with `lock`, takes FOR UPDATE (serialises every money decision on this mandate). */
export async function loadMandate(t: Tx | null, id: string, lock = false): Promise<MandateRow | null> {
  const q = t ? t.query.bind(t) : query;
  const [r] = await q<Raw>(`SELECT ${COLS} FROM mandates WHERE id = $1::uuid${lock ? " FOR UPDATE" : ""}`, [id]);
  return r ? rowOf(r) : null;
}

export async function audit(t: Tx | null, actor: string, action: string, subject: string | null, data: Record<string, unknown> = {}) {
  const q = t ? t.query.bind(t) : query;
  await q("INSERT INTO audit_events (actor, action, subject, data) VALUES ($1, $2, $3, $4::jsonb)",
    [actor, action, subject, JSON.stringify(data)]);
}

export async function viewOf(t: Tx | null, m: MandateRow): Promise<MandateView> {
  const q = t ? t.query.bind(t) : query;
  const [s] = await q<{ spent: string; pending: string }>(
    `SELECT coalesce(sum(amount) FILTER (WHERE status = 'completed'), 0)::text AS spent,
            count(*) FILTER (WHERE status = 'pending_approval')::text AS pending
       FROM payment_requests WHERE mandate_id = $1::uuid`, [m.id]);
  return {
    id: m.id, agentName: m.agentName, purpose: m.purpose, status: m.status,
    budget: m.budget.toString(), perPaymentLimit: m.perPaymentLimit.toString(),
    remainingBudget: (await balanceOf(t, m.accountId)).toString(), spent: toMoney(s?.spent).toString(),
    pendingApprovals: Number(s?.pending ?? 0),
    allowedMerchants: m.allowedMerchants, allowRecurring: m.allowRecurring, expiresAt: m.expiresAt.toISOString(),
    apiKeyPrefix: m.apiKeyPrefix, createdAt: m.createdAt.toISOString(), closedAt: m.closedAt?.toISOString() ?? null,
  };
}

/**
 * Close a mandate (caller holds its row lock): release whatever is left back to the wallet,
 * decline requests still waiting for approval, record why.
 */
export async function closeMandate(t: Tx, m: MandateRow, status: "revoked" | "expired", actor: string): Promise<MandateRow> {
  if (m.status !== "active") return m;
  const remaining = await balanceOf(t, m.accountId);
  if (remaining > ZERO) {
    const wallet = await walletOf(t, m.userId);
    await post(t, {
      kind: "mandate_release", refId: m.id, memo: `Mandate ${status}: ${m.agentName}`,
      legs: [{ accountId: m.accountId, amount: -remaining }, { accountId: wallet, amount: remaining }],
    });
  }
  const [r] = await t.query<Raw>(
    `UPDATE mandates SET status = $2, closed_at = now() WHERE id = $1::uuid RETURNING ${COLS}`, [m.id, status]);
  const declined = await t.query(
    `UPDATE payment_requests SET status = 'declined', decision_reason = 'mandate_closed', decided_at = now()
      WHERE mandate_id = $1::uuid AND status = 'pending_approval' RETURNING id`, [m.id]);
  await audit(t, actor, status === "revoked" ? "mandate_revoked" : "mandate_expired", m.id,
    { released: remaining.toString(), declinedRequests: declined.length });
  return rowOf(r);
}

/** If the mandate is active but past expiry, close it now (lazy expiry). Caller holds the row lock. */
export async function expireIfDue(t: Tx, m: MandateRow): Promise<MandateRow> {
  return m.status === "active" && m.expiresAt.getTime() <= Date.now() ? closeMandate(t, m, "expired", "system") : m;
}

async function expireDueFor(userId: string) {
  const due = await query<{ id: string }>(
    "SELECT id FROM mandates WHERE user_id = $1::uuid AND status = 'active' AND expires_at <= now()", [userId]);
  for (const { id } of due) {
    await tx(async (t) => {
      const m = await loadMandate(t, id, true);
      if (m) await expireIfDue(t, m);
    });
  }
}

export function validateMandateInput(i: MandateInput): string | null {
  const name = i.agentName?.trim() ?? "", purpose = i.purpose?.trim() ?? "";
  if (name.length < 1 || name.length > 60) return "agentName must be 1-60 characters";
  if (purpose.length < 1 || purpose.length > 200) return "purpose must be 1-200 characters";
  if (typeof i.budget !== "bigint" || i.budget <= ZERO) return "budget must be a positive amount";
  if (typeof i.perPaymentLimit !== "bigint" || i.perPaymentLimit <= ZERO) return "perPaymentLimit must be a positive amount";
  if (i.perPaymentLimit > i.budget) return "perPaymentLimit cannot exceed budget";
  if (!Array.isArray(i.allowedMerchants) || i.allowedMerchants.length > 50 || i.allowedMerchants.some((x) => typeof x !== "string"))
    return "allowedMerchants must be a list of merchant ids";
  if (typeof i.allowRecurring !== "boolean") return "allowRecurring must be a boolean";
  const exp = i.expiresAt instanceof Date ? i.expiresAt.getTime() : NaN;
  if (!Number.isFinite(exp) || exp <= Date.now()) return "expiresAt must be in the future";
  if (exp > Date.now() + MAX_DAYS * 86_400_000) return `expiresAt must be within ${MAX_DAYS} days`;
  return null;
}

const err = (status: number, code: string, message: string) => ({ status, body: { error: { code, message } } });

export async function createMandate(userId: string, input: MandateInput, idemKey: string): Promise<{ status: number; body: unknown }> {
  const bad = validateMandateInput(input);
  if (bad) return err(400, "invalid_mandate", bad);
  const allowed = [...new Set(input.allowedMerchants)].sort();
  if (allowed.length) {
    const found = await query<{ id: string }>("SELECT id FROM merchants WHERE id = ANY($1::text[])", [allowed]);
    if (found.length !== allowed.length) {
      const known = new Set(found.map((f) => f.id));
      return err(400, "unknown_merchant", `Unknown merchant: ${allowed.filter((a) => !known.has(a)).join(", ")}`);
    }
  }
  const hashed = {
    agentName: input.agentName.trim(), purpose: input.purpose.trim(), budget: input.budget,
    perPaymentLimit: input.perPaymentLimit, allowedMerchants: allowed, allowRecurring: input.allowRecurring,
    expiresAt: input.expiresAt.toISOString(),
  };
  // The plaintext key is never stored (not even in the idempotency response); a replay gets apiKey: null.
  let apiKey: string | null = null;
  const res = await idempotent(`user:${userId}`, idemKey, hashed, async (t) => {
    await t.query("SELECT 1 FROM users WHERE id = $1::uuid FOR UPDATE", [userId]); // one wallet debit at a time per user
    const wallet = await walletOf(t, userId);
    const balance = await balanceOf(t, wallet);
    if (balance < input.budget)
      return err(402, "insufficient_funds", `Wallet balance ${balance} VND is less than the budget ${input.budget} VND`);
    const key = "lsh_" + randomToken(32);
    const account = await createAccount(t, { kind: "mandate", userId, name: `Mandate: ${hashed.agentName}` });
    const [r] = await t.query<Raw>(
      `INSERT INTO mandates (user_id, agent_name, purpose, account_id, budget, per_payment_limit, allowed_merchants,
         allow_recurring, expires_at, api_key_hash, api_key_prefix)
       VALUES ($1::uuid, $2, $3, $4::uuid, $5::bigint, $6::bigint, $7::text[], $8, $9::timestamptz, $10, $11)
       RETURNING ${COLS}`,
      [userId, hashed.agentName, hashed.purpose, account, input.budget.toString(), input.perPaymentLimit.toString(),
        allowed, input.allowRecurring, hashed.expiresAt, sha256Hex(key), key.slice(0, 12)]);
    const m = rowOf(r);
    await post(t, {
      kind: "mandate_fund", refId: m.id, memo: `Fund mandate: ${m.agentName}`,
      legs: [{ accountId: wallet, amount: -input.budget }, { accountId: account, amount: input.budget }],
    });
    await audit(t, `user:${userId}`, "mandate_created", m.id,
      { agentName: m.agentName, budget: m.budget.toString(), perPaymentLimit: m.perPaymentLimit.toString(), allowedMerchants: allowed });
    apiKey = key;
    return { status: 201, body: { mandate: await viewOf(t, m), apiKey: null } };
  });
  if (res.status !== 201) return res;
  const body = res.body as { mandate: MandateView };
  return {
    status: 201,
    body: res.replayed
      ? { ...body, apiKey: null, note: "Replayed request: the API key is shown only once, on the original response." }
      : { ...body, apiKey },
  };
}

export async function listMandates(userId: string): Promise<MandateView[]> {
  await expireDueFor(userId);
  const rows = await query<Raw>(`SELECT ${COLS} FROM mandates WHERE user_id = $1::uuid ORDER BY created_at DESC`, [userId]);
  return Promise.all(rows.map((r) => viewOf(null, rowOf(r))));
}

/** One mandate of this user (lazily expired); throws 404 if it is not theirs. */
export async function getMandate(userId: string, mandateId: string): Promise<MandateView> {
  return tx(async (t) => {
    let m = await loadMandate(t, mandateId, true);
    if (!m || m.userId !== userId) throw new HttpError(404, "not_found", "Mandate not found");
    m = await expireIfDue(t, m);
    return viewOf(t, m);
  });
}

/** Agent-side view of its own mandate (lazily expired). */
export async function getMandateForAgent(mandateId: string): Promise<MandateView> {
  return tx(async (t) => {
    const m = await loadMandate(t, mandateId, true);
    if (!m) throw new HttpError(404, "not_found", "Mandate not found");
    return viewOf(t, await expireIfDue(t, m));
  });
}

export async function revokeMandate(userId: string, mandateId: string): Promise<MandateView> {
  return tx(async (t) => {
    let m = await loadMandate(t, mandateId, true);
    if (!m || m.userId !== userId) throw new HttpError(404, "not_found", "Mandate not found");
    m = await expireIfDue(t, m);
    m = await closeMandate(t, m, "revoked", `user:${userId}`);
    return viewOf(t, m);
  });
}

/** Accepts "Bearer lsh_..." or a bare "lsh_..." key. Rejects malformed keys without touching the DB. */
export async function mandateForApiKey(bearer: string): Promise<MandateRow | null> {
  const key = (bearer ?? "").trim().replace(/^Bearer\s+/i, "");
  if (!API_KEY_RE.test(key)) return null;
  const [r] = await query<Raw>(`SELECT ${COLS} FROM mandates WHERE api_key_hash = $1`, [sha256Hex(key)]);
  return r ? rowOf(r) : null;
}
