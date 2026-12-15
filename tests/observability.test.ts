// nexxo-fp: 51c06917
import { beforeAll, afterAll, expect, it, vi } from "vitest";
import { closeDb, resetDb } from "./helpers";
import { proxy } from "@/proxy";
import { GET as health } from "@/app/api/health/route";
import { GET as metrics } from "@/app/api/metrics/route";
import { idempotent } from "@/core/idempotency";
import * as db from "@/lib/db";

vi.mock("next/server", async (original) => ({
  ...await original<typeof import("next/server")>(), connection: async () => {},
}));

beforeAll(resetDb);
afterAll(closeDb);

it("checks database availability at request time", async () => {
  const res = await health();
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(await res.json()).toMatchObject({
    status: "ok", db: { ok: true, latencyMs: expect.any(Number) },
    version: expect.any(String), uptimeS: expect.any(Number),
  });
  vi.spyOn(db, "query").mockRejectedValueOnce(new Error("database unavailable"));
  try {
    const degraded = await health();
    expect(degraded.status).toBe(503);
    expect(await degraded.json()).toMatchObject({ status: "degraded", db: { ok: false } });
  } finally {
    vi.restoreAllMocks();
  }
});

it.each(["caller_123", "", "short", "a".repeat(129), "bad.value"])("forwards and echoes a valid request ID", (incoming) => {
  const res = proxy(new Request("http://localhost/api/health", {
    headers: incoming ? { "x-request-id": incoming } : {},
  }));
  const id = res.headers.get("x-request-id");
  expect(id).toMatch(incoming === "caller_123" ? /^caller_123$/ : /^[a-f0-9-]{36}$/);
  expect(res.headers.get("x-middleware-request-x-request-id")).toBe(id);
});

async function scrape() {
  const response = await metrics();
  expect(response.headers.get("content-type")).toContain("version=0.0.4");
  const lines = (await response.text()).trimEnd().split("\n");
  const values = new Map<string, number>();
  for (let i = 0; i < lines.length; i += 2) {
    const sample = /^(leash_[a-z_]+_total) ([0-9]+)$/.exec(lines[i + 1]);
    expect(sample).toBeTruthy();
    const [, name, value] = sample!;
    expect(lines[i]).toBe(`# TYPE ${name} counter`);
    values.set(name, Number(value));
  }
  return values;
}

it("exports an additional replay only after the repeated call", async () => {
  const name = "leash_idempotency_replays_total";
  const baseline = (await scrape()).get(name)!;
  const work = vi.fn(async () => ({ status: 200, body: {} }));
  await idempotent("obs", "observe-key", {}, work);
  expect((await scrape()).get(name)).toBe(baseline);
  expect((await idempotent("obs", "observe-key", {}, work)).replayed).toBe(true);
  expect(work).toHaveBeenCalledTimes(1);
  expect((await scrape()).get(name)).toBe(baseline + 1);
});
