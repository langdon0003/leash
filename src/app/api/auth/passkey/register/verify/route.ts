// nexxo-fp: 08c9050b
import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { checkOrigin, getUser, unauthorized } from "@/auth/session";
import { rpContext, verifyRegistration } from "@/auth/webauthn";
import { jsonError, readJson } from "@/auth/http";

export async function POST(req: Request) {
  const bad = checkOrigin(req);
  if (bad) return bad;
  const user = await getUser();
  if (!user) return unauthorized();
  const body = await readJson(req);
  if (!body) return jsonError("invalid_body", "Expected a WebAuthn registration response.", 400);
  const r = await verifyRegistration(user, await rpContext(), body as unknown as RegistrationResponseJSON, req.headers.get("user-agent"));
  if (!r.ok) return jsonError(r.reason, "Could not add this passkey. Please try again.", 400);
  return Response.json({ ok: true, passkey: { id: r.id, name: r.name } });
}
