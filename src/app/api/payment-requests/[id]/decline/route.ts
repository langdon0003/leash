// nexxo-fp: 0940ca8e
import { checkOrigin, getUser, unauthorized } from "@/auth/session";
import { declinePayment } from "@/core/payments";
import { handleError, json } from "@/core/agent-auth";

/** Rejecting moves no money, so it needs no passkey. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const bad = checkOrigin(req);
  if (bad) return bad;
  const user = await getUser();
  if (!user) return unauthorized();
  const { id } = await params;
  try {
    return json({ request: await declinePayment(user.id, id) });
  } catch (e) {
    return handleError(e);
  }
}
