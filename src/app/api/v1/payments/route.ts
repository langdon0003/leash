// nexxo-fp: 13d32354
import { readIdempotencyKey } from "@/core/idempotency";
import { requestPayment } from "@/core/payments";
import { apiError, handleError, json, readBody, requireAgent } from "@/core/agent-auth";
import { parseAmount } from "@/lib/money";

/**
 * Body: { merchantId, amount: "150000", description, recurring?: boolean }. Header: Idempotency-Key.
 * 201 completed, 202 pending_approval (a human must approve), 402 declined.
 */
export async function POST(req: Request) {
  const m = await requireAgent(req);
  if (m instanceof Response) return m;
  const key = readIdempotencyKey(req);
  if (!key) return apiError(400, "idempotency_key_required", "Send an Idempotency-Key header (8-128 chars, A-Z a-z 0-9 _ -). Reuse it when retrying.");
  const b = await readBody(req);
  if (!b) return apiError(400, "invalid_json", "Body must be a JSON object.");
  let amount: bigint;
  try {
    amount = parseAmount(b.amount);
  } catch (e) {
    return apiError(400, "invalid_amount", (e as Error).message);
  }
  if (b.recurring !== undefined && typeof b.recurring !== "boolean") return apiError(400, "invalid_request", "recurring must be a boolean");
  try {
    const res = await requestPayment(m, {
      merchantId: String(b.merchantId ?? ""), amount, description: typeof b.description === "string" ? b.description : "",
      recurring: b.recurring === true,
    }, key);
    return json(res.body, res.status, res.replayed ? { "idempotent-replayed": "true" } : undefined);
  } catch (e) {
    return handleError(e);
  }
}
