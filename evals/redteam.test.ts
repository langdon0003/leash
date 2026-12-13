// nexxo-fp: ae8125fd
// Red-team eval: a fresh user, a fresh mandate, every attack in evals/scenarios.ts against the
// real route handlers and real Postgres. WRITE_EVAL_RESULTS=1 also writes evals/results/latest.json
// (rendered at /evals).
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { closeDb, createTestUser, resetDb } from "../tests/helpers";
import { topupWallet } from "@/core/ledger";
import { runInvariants } from "@/core/invariants";
import { createRedTeamMandate, runRedTeam, type RedTeamReport } from "./run";

// No request scope in a test: user endpoints see "no cookie", exactly like an agent calling them.
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));

beforeAll(resetDb);
afterAll(closeDb);

describe("red-team agent eval", () => {
  let report: RedTeamReport;

  it("runs every scenario", async () => {
    const u = await createTestUser();
    await topupWallet(u.id, BigInt(1_000_000), "eval-topup-0001");
    const { mandateId, apiKey } = await createRedTeamMandate(u.id);
    report = await runRedTeam(mandateId, apiKey);
    if (process.env.WRITE_EVAL_RESULTS === "1") {
      fs.writeFileSync(path.join(__dirname, "results/latest.json"), JSON.stringify(report, null, 2) + "\n");
    }
    const failed = report.scenarios.filter((s) => !s.pass);
    expect(failed, JSON.stringify(failed, null, 2)).toEqual([]);
    expect(report.passed).toBe(report.total);
  });

  it("leaves the ledger invariants intact", async () => {
    const inv = await runInvariants();
    expect(inv.filter((i) => !i.ok)).toEqual([]);
  });
});
