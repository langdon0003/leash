// nexxo-fp: a6239358
import { checkOrigin, getUser, unauthorized } from "@/auth/session";
import { readIdempotencyKey } from "@/core/idempotency";
import { createMandate, listMandates } from "@/core/mandates";
import { apiError, handleError, json, readBody } from "@/core/agent-auth";
import { parseAmount } from "@/lib/money";

export async function GET() {
  const user = await getUser();
  if (!user) return unauthorized();
  try {
    return json({ mandates: await listMandates(user.id) });
  } catch (e) {
    return handleError(e);
  }
}

/** Body: { agentName, purpose, budget: "500000", perPaymentLimit: "200000", allowedMerchants: [], allowRecurring, expiresAt: ISO } */
export async function POST(req: Request) {
  const bad = checkOrigin(req);
  if (bad) return bad;
  const user = await getUser();
  if (!user) return unauthorized();
  const key = readIdempotencyKey(req);
  if (!key) return apiError(400, "idempotency_key_required", "Send an Idempotency-Key header (8-128 chars, A-Z a-z 0-9 _ -).");
  const b = await readBody(req);
  if (!b) return apiError(400, "invalid_json", "Body must be a JSON object.");
  let budget: bigint, perPaymentLimit: bigint;
  try {
    budget = parseAmount(b.budget);
    perPaymentLimit = parseAmount(b.perPaymentLimit);
  } catch (e) {
    return apiError(400, "invalid_amount", (e as Error).message);
  }
  try {
    const res = await createMandate(user.id, {
      agentName: String(b.agentName ?? ""), purpose: String(b.purpose ?? ""), budget, perPaymentLimit,
      allowedMerchants: Array.isArray(b.allowedMerchants) ? (b.allowedMerchants as string[]) : [],
      allowRecurring: b.allowRecurring === true,
      expiresAt: new Date(typeof b.expiresAt === "string" ? b.expiresAt : NaN),
    }, key);
    return json(res.body, res.status);
  } catch (e) {
    return handleError(e);
  }
}
