// nexxo-fp: 4bbfdb5e
import { connection } from "next/server";
import { query } from "@/lib/db";

export async function GET() {
  await connection();
  const start = performance.now();
  let ok = true;
  try {
    await query("SELECT 1");
  } catch {
    ok = false;
  }
  return Response.json({
    status: ok ? "ok" : "degraded",
    db: { ok, latencyMs: Math.round(performance.now() - start) },
    version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) || "dev",
    uptimeS: Math.floor(process.uptime()),
  }, { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
