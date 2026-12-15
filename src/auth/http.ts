// nexxo-fp: 3c7fb466
// Small HTTP helpers shared by the auth routes.
import { observe } from "@/lib/metrics";
import { query, type Tx } from "@/lib/db";

export function jsonError(code: string, message: string, status: number, headers?: HeadersInit): Response {
  if (status === 429) observe("rate_limited");
  return Response.json({ error: { code, message } }, { status, headers });
}

export async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const v = await req.json();
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Best-effort client IP (first X-Forwarded-For hop, set by the platform proxy). */
export function clientIp(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0].trim() || req.headers.get("x-real-ip") || "unknown";
}

export async function audit(t: Tx | null, actor: string, action: string, subject: string | null, data: Record<string, unknown> = {}) {
  const sql = "INSERT INTO audit_events (actor, action, subject, data) VALUES ($1, $2, $3, $4::jsonb)";
  const params = [actor, action, subject, JSON.stringify(data)];
  if (t) await t.query(sql, params);
  else await query(sql, params);
}
