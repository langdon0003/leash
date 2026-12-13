// nexxo-fp: ab227aa1
import { getUser, unauthorized } from "@/auth/session";
import { listPaymentRequests } from "@/core/payments";
import { apiError, handleError, json } from "@/core/agent-auth";

const STATUSES = ["completed", "pending_approval", "rejected", "declined"];

/** GET /api/payment-requests?status=pending_approval&mandateId=<uuid> */
export async function GET(req: Request) {
  const user = await getUser();
  if (!user) return unauthorized();
  const url = new URL(req.url);
  const status = url.searchParams.get("status") ?? undefined;
  if (status && !STATUSES.includes(status)) return apiError(400, "invalid_status", `status must be one of ${STATUSES.join(", ")}`);
  try {
    return json({ requests: await listPaymentRequests(user.id, { status, mandateId: url.searchParams.get("mandateId") ?? undefined }) });
  } catch (e) {
    return handleError(e);
  }
}
