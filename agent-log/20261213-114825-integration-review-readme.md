<!-- nexxo-fp: 743a30c3 -->
# Integration, review, README (orchestrator)

- **Tool / model:** Claude Code / claude-opus-5-5 (orchestrator)
- **Task:** Merge the 5 parallel agents' work, review the money paths, run the full suite + build, end-to-end check over HTTP, dispatch a UI cleanup agent, write README and LICENSE.
- **Files changed:** src/app/api/invariants/route.ts (`export const dynamic` is invalid under `cacheComponents`; replaced with `await connection()`), vitest.config.ts (`import.meta.dirname`), package.json (`evals` script uses real Postgres, requested by EVALS), README.md, LICENSE, AGENTS.md (Next.js re-added its upgrade block; kept, Nexxo template untouched).
- **How checked:**
  - `npm test` 69/69 on real Postgres 17 (serial run, one shared DB), `tsc --noEmit` clean, `eslint` clean, `next build` ok, `scripts/fp.sh --check` ok.
  - curl E2E against `next dev`: OTP sign-up (code from dev log) -> top-up + replay header on same key -> create mandate (budget moved to mandate account, wallet 5,000,000 -> 2,000,000) -> agent payments: within policy 201, unlisted merchant 202 pending, over budget 402, over per-payment limit 202 -> MCP tools/list + `pay` 201 -> pending list shows request -> chaos 50 sent / 1 applied / 49 replayed -> red-team 16/16 -> /api/invariants all ok.
  - Read the ledger post() and payments decide()/lock order: mandate row lock then global ledger lock everywhere (revoke, approve, pay), so no lock-order deadlock.
- **Found / fixed:** production server without RESEND_API_KEY returns 503 for OTP (intended). My own E2E script broke under zsh word splitting and grabbed `apiKeyPrefix` instead of the key; fixed in the script, not a product bug.
