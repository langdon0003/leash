// nexxo-fp: 021d014d
import { paymentForMandate } from "@/core/payments";
import { apiError, json, requireAgent } from "@/core/agent-auth";

/** Poll a payment request made with this key (e.g. to see if the human approved it). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const m = await requireAgent(req);
  if (m instanceof Response) return m;
  const { id } = await params;
  const p = await paymentForMandate(m.id, id);
  if (!p) return apiError(404, "not_found", "Payment request not found");
  return json({ payment: p });
}
