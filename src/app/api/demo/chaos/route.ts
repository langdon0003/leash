// nexxo-fp: 03a74cac
// Fires 50 concurrent top-ups with ONE idempotency key: exactly one must apply, 49 must replay.
import { checkOrigin, getUser, unauthorized } from "@/auth/session";
import { balanceOf, topupWallet, walletOf } from "@/core/ledger";
import { randomToken } from "@/lib/crypto";

const SENT = 50;

export async function POST(req: Request) {
  const bad = checkOrigin(req);
  if (bad) return bad;
  const user = await getUser();
  if (!user) return unauthorized();
  const wallet = await walletOf(null, user.id);
  const balanceBefore = await balanceOf(null, wallet);
  const key = `chaos_${randomToken(16)}`;
  const results = await Promise.all(Array.from({ length: SENT }, () => topupWallet(user.id, BigInt(1000), key)));
  const balanceAfter = await balanceOf(null, wallet);
  return Response.json({
    sent: SENT,
    applied: results.filter((r) => !r.replayed && r.status === 200).length,
    replayed: results.filter((r) => r.replayed).length,
    balanceBefore: balanceBefore.toString(),
    balanceAfter: balanceAfter.toString(),
  });
}
