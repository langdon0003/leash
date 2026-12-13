// nexxo-fp: cbe34029
// Browser-side fetch wrapper for the Leash HTTP API (docs/CONTRACTS.md).
// JSON in/out, error shape { error: { code, message } }, 401 -> /login.
// Money stays a decimal string on the wire; convert with BigInt only for display/math.
import type { MandateView } from "@/core/mandates";
import type { PaymentRequestView } from "@/core/payments";
import type { RedTeamReport } from "../../evals/run";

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

/** Bigint from a decimal-string money field. */
export function big(v: string | bigint | null | undefined): bigint {
  return BigInt(v ?? 0);
}

// ---- Response types: exactly what the routes in src/app/api return ----

// Mandate, PaymentRequest and the red-team report reuse the server's own view types (type-only, erased at build).
export type Mandate = MandateView;
export type PaymentRequest = PaymentRequestView;
export type { DecisionReason } from "@/core/payments";
export type { ScenarioResult } from "../../evals/run";

export type Wallet = { walletBalance: string; lockedInMandates: string; total: string };
export type HistoryTx = {
  id: string; seq: string; kind: string; memo: string; refId: string | null; createdAt: string; hash: string;
  legs: { accountId: string; accountName: string; amount: string }[];
};
export type Merchant = { id: string; name: string; category: string };
export type InvariantsReport = { ok: boolean; checkedAt: string; checks: { name: string; ok: boolean; detail: string }[] };
export type ChaosResult = { sent: number; applied: number; replayed: number; balanceBefore: string; balanceAfter: string };

export type WalletHistoryResponse = { items: HistoryTx[] };
export type MerchantsResponse = { merchants: Merchant[] };
export type MandatesResponse = { mandates: Mandate[] };
export type MandateDetailResponse = { mandate: Mandate; payments: PaymentRequest[] };
export type CreateMandateResponse = { mandate: Mandate; apiKey: string | null };
export type PaymentRequestsResponse = { requests: PaymentRequest[] };
export type PaymentRequestResponse = { request: PaymentRequest };
export type AgentRunResponse = RedTeamReport & { redTeamMandateId: string; temporaryBudget: string };

/** New idempotency key; call in event handlers only (not during render). */
export function newIdemKey(): string {
  return crypto.randomUUID();
}
