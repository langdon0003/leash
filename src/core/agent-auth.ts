// nexxo-fp: 9725a416
// HTTP helpers for the agent API and the mandate/payment session routes.
// Agent routes authenticate ONLY with "Authorization: Bearer lsh_..."; they never read user cookies.
import { HttpError, mandateForApiKey, type MandateRow } from "@/core/mandates";

export function json(body: unknown, status = 200, headers?: HeadersInit): Response {
  return new Response(JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v)), {
    status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  });
}

export function apiError(status: number, code: string, message: string, headers?: HeadersInit): Response {
  return json({ error: { code, message } }, status, headers);
}

export async function requireAgent(req: Request): Promise<MandateRow | Response> {
  const h = req.headers.get("authorization") ?? "";
  const m = /^Bearer\s+/i.test(h) ? await mandateForApiKey(h) : null;
  return m ?? apiError(401, "invalid_agent_key", "Send the mandate key as 'Authorization: Bearer lsh_...'.",
    { "www-authenticate": 'Bearer realm="leash-agent"' });
}

/** Turns HttpError into a JSON error response; anything else is a 500 without internals. */
export function handleError(e: unknown): Response {
  if (e instanceof HttpError) return apiError(e.status, e.code, e.message);
  console.error(e);
  return apiError(500, "internal_error", "Something went wrong.");
}

export async function readBody(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const b = await req.json();
    return b && typeof b === "object" && !Array.isArray(b) ? (b as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
