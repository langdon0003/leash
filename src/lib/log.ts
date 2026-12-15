// nexxo-fp: 1d11fca6
import type { Counter } from "./metrics";

export function validRequestId(value: string | null): value is string {
  return value !== null && /^[A-Za-z0-9_-]{8,128}$/.test(value);
}

// Only fixed event names and numeric fields reach stdout. Never pass request bodies or headers.
export function log(level: "info" | "warn", msg: Counter, requestId: string | null, count: number) {
  console.log(JSON.stringify({ ts: new Date().toISOString(), level, msg, requestId, count }));
}
