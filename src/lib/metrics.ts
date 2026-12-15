// nexxo-fp: 9a3f0da5
import { headers } from "next/headers";
import { log, validRequestId } from "./log";

const initial = {
  payments_created: 0, payments_auto_approved: 0, payments_pending_approval: 0,
  payments_declined: 0, payments_completed: 0, idempotency_replays: 0,
  idempotency_key_reused: 0, rate_limited: 0, ledger_insufficient_funds: 0,
};
export type Counter = keyof typeof initial;

// Fluid Compute instances restart and scale independently. Export to OTel/Vercel metrics
// for fleet-wide monitoring. Share the counters across route bundles in this process.
const runtime = globalThis as typeof globalThis & { leashCounters?: typeof initial };
const counters = runtime.leashCounters ??= initial;

async function currentRequestId() {
  try {
    const id = (await headers()).get("x-request-id");
    return validRequestId(id) ? id : null;
  } catch {
    return null;
  }
}

export function observe(event: Counter) {
  const count = ++counters[event];
  // Core functions can also run outside Next's request context (CLI, tests).
  void currentRequestId().then(id => log("info", event, id, count));
}

export function prometheusText() {
  return Object.entries(counters).map(([key, count]) =>
    `# TYPE leash_${key}_total counter\nleash_${key}_total ${count}\n`).join("");
}
