// nexxo-fp: 4371ad73
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { checkOrigin, createSession } from "@/auth/session";
import { rpContext, verifyLogin } from "@/auth/webauthn";
import { jsonError, readJson } from "@/auth/http";

export async function POST(req: Request) {
  const bad = checkOrigin(req);
  if (bad) return bad;
  const body = await readJson(req);
  if (!body) return jsonError("invalid_body", "Expected a WebAuthn authentication response.", 400);
  const userId = await verifyLogin(await rpContext(), body as unknown as AuthenticationResponseJSON);
  if (!userId) return jsonError("passkey_rejected", "That passkey was not recognised. Try again or use an email code.", 401);
  await createSession(userId);
  return Response.json({ ok: true });
}
