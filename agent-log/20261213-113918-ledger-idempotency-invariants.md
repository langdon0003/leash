<!-- nexxo-fp: 330f4ecf -->
# LEDGER: ledger, idempotency, invariants, wallet routes

- Tool / model: Claude Code / claude-opus-5-5 (subagent "LEDGER")
- Task: implement the LEDGER module per docs/CONTRACTS.md: hash-chained double-entry ledger (`post`, balances, wallets, history, `verifyChain`), transactional idempotency keys, live invariants, and the wallet / topup / history / invariants / chaos API routes, with tests against real Postgres.

## Files
- src/core/ledger.ts (also exports `txHash`, `MAX_TOPUP`, `topupWallet` used by the topup and chaos routes)
- src/core/idempotency.ts
- src/core/invariants.ts
- src/app/api/wallet/route.ts, src/app/api/wallet/topup/route.ts, src/app/api/wallet/history/route.ts
- src/app/api/invariants/route.ts, src/app/api/demo/chaos/route.ts
- tests/ledger.test.ts, tests/idempotency.test.ts, tests/invariants.test.ts

## Verification
- `TEST_DATABASE_URL=postgres://localhost/leash_test_ledger npm test -- tests/ledger.test.ts tests/idempotency.test.ts tests/invariants.test.ts`: 23/23 pass, 3 runs in a row (a private DB because other agents reset `leash_test` in parallel).
- Same files on PGlite (`npx vitest run ...`): 23/23 pass.
- Covered: fast-check property (random transfers: sum 0, no negatives, chain ok), 30 concurrent conflicting transfers, 50 concurrent identical idempotent requests (1 run, 49 replays), key reuse 422, 4xx replay, rollback frees key, append-only triggers, unbalanced/overdraft raw SQL rejected at commit, tamper detection (memo and amount), invariants healthy + detecting a ghost payment.
- `npx tsc --noEmit`: no errors in these files.
- Bug found and fixed while testing: `ORDER BY seq` after `seq::text AS seq` sorted by the text alias (9 > 10); now orders by the qualified column.
