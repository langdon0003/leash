// nexxo-fp: df828c3b
import { checkOrigin, getUser, unauthorized } from "@/auth/session";
import { MAX_TOPUP, topupWallet } from "@/core/ledger";
import { readIdempotencyKey } from "@/core/idempotency";
import { parseAmount } from "@/lib/money";

const err = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status });

export async function POST(req: Request) {
  const bad = checkOrigin(req);
  if (bad) return bad;
  const user = await getUser();
  if (!user) return unauthorized();
  const key = readIdempotencyKey(req);
  if (!key) return err(400, "idempotency_key_required", "Send an Idempotency-Key header (8-128 chars, A-Z a-z 0-9 _ -).");
  const body = (await req.json().catch(() => null)) as { amount?: unknown } | null;
  let amount: bigint;
  try {
    amount = parseAmount(body?.amount);
  } catch (e) {
    return err(400, "invalid_amount", (e as Error).message);
  }
  if (amount > MAX_TOPUP) return err(400, "amount_too_large", `Top-ups are limited to ${MAX_TOPUP} VND per call.`);
  const res = await topupWallet(user.id, amount, key);
  return Response.json(res.body, { status: res.status, headers: res.replayed ? { "Idempotent-Replayed": "true" } : {} });
}
