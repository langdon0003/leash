// nexxo-fp: 0a4e84ff
import { checkOrigin, getUser, unauthorized } from "@/auth/session";
import { revokeMandate } from "@/core/mandates";
import { apiError, handleError, json } from "@/core/agent-auth";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Revoke: the agent key stops working for payments and the unspent budget returns to the wallet. Safe to repeat. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const bad = checkOrigin(req);
  if (bad) return bad;
  const user = await getUser();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!UUID.test(id)) return apiError(404, "not_found", "Mandate not found");
  try {
    return json({ mandate: await revokeMandate(user.id, id) });
  } catch (e) {
    return handleError(e);
  }
}
