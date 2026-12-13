// nexxo-fp: e071705e
import { checkOrigin, getUser, unauthorized } from "@/auth/session";
import { stepUpOptions } from "@/auth/stepup";
import { assertPendingForUser } from "@/core/payments";
import { handleError, json } from "@/core/agent-auth";

/** Passkey challenge bound to this one payment request. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const bad = checkOrigin(req);
  if (bad) return bad;
  const user = await getUser();
  if (!user) return unauthorized();
  const { id } = await params;
  try {
    await assertPendingForUser(user.id, id);
    return json(await stepUpOptions(user.id, id));
  } catch (e) {
    return handleError(e);
  }
}
