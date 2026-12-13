// nexxo-fp: 0e5f02c9
import { getUser, unauthorized } from "@/auth/session";
import { passkeysOf } from "@/auth/webauthn";

export async function GET() {
  const user = await getUser();
  if (!user) return unauthorized();
  const passkeys = (await passkeysOf(user.id)).map((p) => ({ id: p.id, name: p.name, createdAt: new Date(p.created_at).toISOString() }));
  return Response.json({ user, passkeys }, { headers: { "Cache-Control": "no-store" } });
}
