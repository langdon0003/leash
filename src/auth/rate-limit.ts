// nexxo-fp: 80fedd27
// In-memory fixed-window limiter for per-IP throttling. Per server instance only: the
// per-email OTP limits that matter are enforced in Postgres (see otp.ts).
const buckets = new Map<string, { start: number; count: number }>();

export function hit(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  const b = buckets.get(key);
  if (!b || now - b.start >= windowMs) {
    if (buckets.size > 10_000) buckets.clear(); // crude memory cap
    buckets.set(key, { start: now, count: 1 });
    return true;
  }
  b.count++;
  return b.count <= limit;
}
