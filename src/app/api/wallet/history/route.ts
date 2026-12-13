// nexxo-fp: db8cf95d
import { getUser, unauthorized } from "@/auth/session";
import { query } from "@/lib/db";
import { history, walletOf } from "@/core/ledger";

export async function GET() {
  const user = await getUser();
  if (!user) return unauthorized();
  const wallet = await walletOf(null, user.id);
  const mandates = await query<{ id: string }>("SELECT id FROM accounts WHERE kind = 'mandate' AND user_id = $1::uuid", [user.id]);
  const items = await history([wallet, ...mandates.map((m) => m.id)], 100);
  return Response.json({ items });
}
