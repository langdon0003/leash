// nexxo-fp: dd0c5482
import { checkOrigin, destroySession, getUser } from "@/auth/session";
import { audit } from "@/auth/http";

export async function POST(req: Request) {
  const bad = checkOrigin(req);
  if (bad) return bad;
  const user = await getUser();
  await destroySession();
  if (user) await audit(null, `user:${user.id}`, "logout", user.id);
  return Response.json({ ok: true });
}
