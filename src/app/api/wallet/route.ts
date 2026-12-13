// nexxo-fp: 6e2cc2de
import { getUser, unauthorized } from "@/auth/session";
import { query } from "@/lib/db";
import { balanceOf, walletOf } from "@/core/ledger";
import { toMoney } from "@/lib/money";

export async function GET() {
  const user = await getUser();
  if (!user) return unauthorized();
  const wallet = await walletOf(null, user.id);
  const walletBalance = await balanceOf(null, wallet);
  const [r] = await query<{ s: string }>(
    `SELECT coalesce(sum(e.amount), 0)::text AS s FROM ledger_entries e
       JOIN accounts a ON a.id = e.account_id WHERE a.kind = 'mandate' AND a.user_id = $1::uuid`, [user.id]);
  const locked = toMoney(r?.s);
  return Response.json({ walletBalance: walletBalance.toString(), lockedInMandates: locked.toString(), total: (walletBalance + locked).toString() });
}
