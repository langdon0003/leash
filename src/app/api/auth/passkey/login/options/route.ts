// nexxo-fp: a7aa93dc
import { checkOrigin } from "@/auth/session";
import { loginOptions, rpContext } from "@/auth/webauthn";
import { clientIp, jsonError } from "@/auth/http";
import { hit } from "@/auth/rate-limit";

export async function POST(req: Request) {
  const bad = checkOrigin(req);
  if (bad) return bad;
  if (!hit(`pk-opts:${clientIp(req)}`, 60, 10 * 60_000)) return jsonError("rate_limited", "Too many requests.", 429);
  return Response.json(await loginOptions(await rpContext()));
}
