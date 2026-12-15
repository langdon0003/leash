// nexxo-fp: 044d6e31
import { observe } from "@/lib/metrics";
// Idempotency keys, stored in the same DB transaction as the work they protect.
import { tx, type Tx } from "@/lib/db";
import { canonicalJson, sha256Hex } from "@/lib/crypto";
import { jsonMoney } from "@/lib/money";

type Res = { status: number; body: unknown };

/** Thrown internally to roll back a 5xx result so the key is freed for a retry. */
class Rollback extends Error {
  constructor(public res: Res) { super("rollback"); }
}

/**
 * One DB transaction: INSERT key row (ON CONFLICT DO NOTHING) -> run fn -> store response -> COMMIT.
 * A concurrent duplicate blocks on the primary key until the first commits, then replays.
 * Same key + different body -> 422 idempotency_key_reused. 2xx-4xx results are stored and replayed;
 * 5xx results and thrown exceptions roll back so the key can be retried.
 */
export async function idempotent(scope: string, key: string, body: unknown,
  fn: (t: Tx) => Promise<{ status: number; body: unknown }>): Promise<{ status: number; body: unknown; replayed: boolean }> {
  const requestHash = sha256Hex(canonicalJson(body));
  try {
    return await tx(async (t) => {
      const ins = await t.query(
        `INSERT INTO idempotency_keys (scope, key, request_hash) VALUES ($1, $2, $3)
         ON CONFLICT (scope, key) DO NOTHING RETURNING key`, [scope, key, requestHash]);
      if (!ins.length) {
        const [row] = await t.query<{ request_hash: string; status_code: number | null; response: unknown }>(
          "SELECT request_hash, status_code, response FROM idempotency_keys WHERE scope = $1 AND key = $2", [scope, key]);
        if (!row || row.request_hash !== requestHash || row.status_code === null) {
          observe("idempotency_key_reused");
          return {
            status: 422, replayed: false,
            body: { error: { code: "idempotency_key_reused", message: "This Idempotency-Key was already used with a different request body." } },
          };
        }
        const response = typeof row.response === "string" ? JSON.parse(row.response) : row.response;
        observe("idempotency_replays");
        return { status: row.status_code, body: response, replayed: true };
      }
      const res = await fn(t);
      if (res.status >= 500) throw new Rollback(res);
      const stored = JSON.stringify(res.body ?? null, jsonMoney);
      await t.query("UPDATE idempotency_keys SET status_code = $3, response = $4::jsonb WHERE scope = $1 AND key = $2",
        [scope, key, res.status, stored]);
      return { status: res.status, body: JSON.parse(stored), replayed: false };
    });
  } catch (e) {
    if (e instanceof Rollback) return { ...e.res, replayed: false };
    throw e;
  }
}

const KEY = /^[A-Za-z0-9_-]{8,128}$/;

/** "Idempotency-Key" header, 8..128 chars [A-Za-z0-9_-]; null if missing or malformed. */
export function readIdempotencyKey(req: Request): string | null {
  const k = req.headers.get("idempotency-key");
  return k && KEY.test(k) ? k : null;
}
