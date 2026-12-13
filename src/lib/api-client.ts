// nexxo-fp: cbe34029
// Browser-side fetch wrapper for the Leash HTTP API (docs/CONTRACTS.md).
// JSON in/out, error shape { error: { code, message } }, 401 -> /login.
// Money stays a decimal string on the wire; convert with BigInt only for display/math.

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public body?: unknown) {
    super(message);
  }
}

type Opts = { method?: string; body?: unknown; idempotencyKey?: string; redirectOn401?: boolean };

export async function api<T = unknown>(path: string, opts: Opts = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;
  let res: Response;
  try {
    res = await fetch(path, {
      method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    throw new ApiError(0, "network_error", "Could not reach the server. Check your connection and try again.");
  }
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = text; }
  }
  if (res.status === 401 && opts.redirectOn401 !== false && typeof window !== "undefined") {
    // Hard navigation on purpose: drops all client state of the expired session.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname)}`);
    throw new ApiError(401, "unauthorized", "Please sign in.");
  }
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ApiError(res.status, err?.code ?? `http_${res.status}`, err?.message ?? `Request failed (${res.status})`, data);
  }
  return data as T;
}

/** Accepts either a bare array or an object wrapping one under any of `keys`. */
export function asList<T>(data: unknown, ...keys: string[]): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === "object") {
    for (const k of [...keys, "items", "data", "results"]) {
      const v = (data as Record<string, unknown>)[k];
      if (Array.isArray(v)) return v as T[];
    }
  }
  return [];
}

/** Safe bigint from a wire value (string/number/null). */
export function big(v: unknown): bigint {
  if (typeof v === "bigint") return v;
  if (typeof v === "string" && /^-?\d+$/.test(v)) return BigInt(v);
  if (typeof v === "number" && Number.isSafeInteger(v)) return BigInt(v);
  return BigInt(0);
}

// ---- Wire types (camelCase per contract; normalisers tolerate snake_case) ----

export type Wallet = { walletBalance: string; lockedInMandates: string; total: string };
export type HistoryLeg = { accountId: string; accountName: string; amount: string };
export type HistoryTx = { id: string; seq: string; kind: string; memo: string; refId: string | null; createdAt: string; hash: string; legs: HistoryLeg[] };
export type Merchant = { id: string; name: string; category: string };

export type Mandate = {
  id: string; agentName: string; purpose: string; budget: string; perPaymentLimit: string;
  allowedMerchants: string[]; allowRecurring: boolean; expiresAt: string; status: string;
  spent: string; remaining: string; apiKeyPrefix?: string; createdAt?: string;
};

export type PaymentRequest = {
  id: string; mandateId: string; agentName?: string; merchantId: string; merchantName?: string;
  amount: string; description: string; recurring: boolean; status: string; decisionReason: string; createdAt: string;
};

type Raw = Record<string, unknown>;
const pick = (r: Raw, ...ks: string[]) => { for (const k of ks) if (r[k] !== undefined && r[k] !== null) return r[k]; return undefined; };
const str = (v: unknown) => (v === undefined || v === null ? "" : String(v));

export function toMandate(x: unknown): Mandate {
  const r = (x ?? {}) as Raw;
  const budget = str(pick(r, "budget"));
  const remainingRaw = pick(r, "remaining", "remainingBudget", "remaining_budget", "balance");
  const spentRaw = pick(r, "spent", "spentAmount", "spent_amount");
  const remaining = remainingRaw !== undefined ? str(remainingRaw) : spentRaw !== undefined ? (big(budget) - big(spentRaw)).toString() : budget;
  const spent = spentRaw !== undefined ? str(spentRaw) : (big(budget) - big(remaining)).toString();
  return {
    id: str(pick(r, "id")),
    agentName: str(pick(r, "agentName", "agent_name")),
    purpose: str(pick(r, "purpose")),
    budget,
    perPaymentLimit: str(pick(r, "perPaymentLimit", "per_payment_limit")),
    allowedMerchants: (pick(r, "allowedMerchants", "allowed_merchants") as string[] | undefined) ?? [],
    allowRecurring: Boolean(pick(r, "allowRecurring", "allow_recurring")),
    expiresAt: str(pick(r, "expiresAt", "expires_at")),
    status: str(pick(r, "status")) || "active",
    spent,
    remaining,
    apiKeyPrefix: pick(r, "apiKeyPrefix", "api_key_prefix") as string | undefined,
    createdAt: pick(r, "createdAt", "created_at") as string | undefined,
  };
}

export function toPaymentRequest(x: unknown): PaymentRequest {
  const r = (x ?? {}) as Raw;
  return {
    id: str(pick(r, "id")),
    mandateId: str(pick(r, "mandateId", "mandate_id")),
    agentName: pick(r, "agentName", "agent_name") as string | undefined,
    merchantId: str(pick(r, "merchantId", "merchant_id")),
    merchantName: pick(r, "merchantName", "merchant_name") as string | undefined,
    amount: str(pick(r, "amount")),
    description: str(pick(r, "description")),
    recurring: Boolean(pick(r, "recurring")),
    status: str(pick(r, "status")),
    decisionReason: str(pick(r, "decisionReason", "decision_reason")),
    createdAt: str(pick(r, "createdAt", "created_at")),
  };
}

export function toHistoryTx(x: unknown): HistoryTx {
  const r = (x ?? {}) as Raw;
  const legs = asList<Raw>(pick(r, "legs", "entries") ?? []).map((l) => ({
    accountId: str(pick(l, "accountId", "account_id")),
    accountName: str(pick(l, "accountName", "account_name")) || str(pick(l, "accountId", "account_id")),
    amount: str(pick(l, "amount")),
  }));
  return {
    id: str(pick(r, "id")), seq: str(pick(r, "seq")), kind: str(pick(r, "kind")), memo: str(pick(r, "memo")),
    refId: (pick(r, "refId", "ref_id") as string | undefined) ?? null,
    createdAt: str(pick(r, "createdAt", "created_at")), hash: str(pick(r, "hash")), legs,
  };
}

/** New idempotency key; call in event handlers only (not during render). */
export function newIdemKey(): string {
  return crypto.randomUUID();
}
