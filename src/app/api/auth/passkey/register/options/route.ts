// nexxo-fp: abce2ef8
import { checkOrigin, getUser, unauthorized } from "@/auth/session";
import { registrationOptions, rpContext } from "@/auth/webauthn";

export async function POST(req: Request) {
  const bad = checkOrigin(req);
  if (bad) return bad;
  const user = await getUser();
  if (!user) return unauthorized();
  return Response.json(await registrationOptions(user, await rpContext()));
}
