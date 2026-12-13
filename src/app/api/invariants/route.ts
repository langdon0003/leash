// nexxo-fp: 38b8fa89
import { runInvariants } from "@/core/invariants";

export const dynamic = "force-dynamic";

export async function GET() {
  const checks = await runInvariants();
  return Response.json({ ok: checks.every((c) => c.ok), checkedAt: new Date().toISOString(), checks });
}
