// nexxo-fp: e7b44d8a
import { getUser, unauthorized } from "@/auth/session";
import { getMandate } from "@/core/mandates";
import { listPaymentRequests } from "@/core/payments";
import { apiError, handleError, json } from "@/core/agent-auth";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One mandate plus its payment requests. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getUser();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!UUID.test(id)) return apiError(404, "not_found", "Mandate not found");
  try {
    const mandate = await getMandate(user.id, id);
    return json({ mandate, payments: await listPaymentRequests(user.id, { mandateId: id }) });
  } catch (e) {
    return handleError(e);
  }
}
