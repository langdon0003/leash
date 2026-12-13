// nexxo-fp: 38b8fa89
import { connection } from "next/server";
import { runInvariants } from "@/core/invariants";

export async function GET() {
  await connection(); // always run at request time, never prerendered
  const checks = await runInvariants();
  return Response.json({ ok: checks.every((c) => c.ok), checkedAt: new Date().toISOString(), checks });
}
