// nexxo-fp: 58b2e6b8
// Plain-language labels and date formatting shared by dashboard pages.
import type { DecisionReason } from "@/lib/api-client";

const REASONS: Record<DecisionReason, string> = {
  within_policy: "Within the rules",
  merchant_not_allowed: "Merchant not on the allow-list",
  over_per_payment_limit: "Above the per-payment limit",
  recurring_not_allowed: "Recurring payments are not allowed",
  insufficient_budget: "Not enough budget left",
  mandate_inactive: "Mandate is revoked or expired",
  mandate_closed: "Mandate was closed before you decided",
  approved_by_user: "Approved by you with a passkey",
  rejected_by_user: "Declined by you",
};

export function reasonText(code: string): string {
  return REASONS[code as DecisionReason] ?? code;
}

const TX_KINDS: Record<string, string> = {
  topup: "Top-up",
  mandate_fund: "Budget locked for agent",
  mandate_release: "Budget released to wallet",
  agent_payment: "Agent payment",
};
export function txKindText(kind: string): string {
  return TX_KINDS[kind] ?? kind.replace(/_/g, " ");
}

export function fmtDate(iso: string | undefined, withTime = false): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-GB", withTime
    ? { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }
    : { day: "numeric", month: "short", year: "numeric" });
}
