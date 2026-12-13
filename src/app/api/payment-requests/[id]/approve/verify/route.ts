// nexxo-fp: fd38f5fb
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { checkOrigin, getUser, unauthorized } from "@/auth/session";
import { verifyStepUp } from "@/auth/stepup";
import { approvePayment, assertPendingForUser } from "@/core/payments";
import { apiError, handleError, json, readBody } from "@/core/agent-auth";

/** Body: the WebAuthn assertion (or { response: assertion }). Pays only if the passkey check passes. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const bad = checkOrigin(req);
  if (bad) return bad;
  const user = await getUser();
  if (!user) return unauthorized();
  const { id } = await params;
  const b = await readBody(req);
  if (!b) return apiError(400, "invalid_json", "Body must be the passkey assertion JSON.");
  const assertion = (b.response && typeof b.response === "object" && "id" in (b.response as object) ? b.response : b) as AuthenticationResponseJSON;
  try {
    await assertPendingForUser(user.id, id);
    if (!(await verifyStepUp(user.id, id, assertion))) return apiError(403, "step_up_failed", "Passkey verification failed.");
    const request = await approvePayment(user.id, id);
    return json({ request });
  } catch (e) {
    return handleError(e);
  }
}
