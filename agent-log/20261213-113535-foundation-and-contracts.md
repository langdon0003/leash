<!-- nexxo-fp: 542ac793 -->
# Foundation + contracts (orchestrator)

- **Tool / model:** Claude Code / claude-opus-5-5 (orchestrator)
- **Task:** Scaffold Next.js 16 app, design the schema with DB-enforced money invariants, write the shared SQL/money/crypto helpers, and fix module contracts + file ownership so 5 agents can build in parallel without touching each other's files.
- **Files changed:** db/schema.sql, src/lib/{db,money,crypto}.ts, src/core/merchants.ts, scripts/{migrate.ts,fp.sh}, tests/helpers.ts, vitest.config.ts, package.json, docs/CONTRACTS.md, AGENTS.md (project notes appended below the unchanged Nexxo template), scaffold files (fingerprints).
- **How checked:** `npm run db:migrate` against local Postgres 17 twice (schema is idempotent), `scripts/fp.sh --check` all ok, `tsc --noEmit` clean except Next-generated LayoutProps type (generated at dev/build).
- **Key decisions:** no ORM (money SQL readable top to bottom); signed-amount double entry; DB constraint trigger rejects unbalanced transactions and negative balances at COMMIT; append-only triggers; mandate budget lives in its own ledger account so overspending is structurally impossible; global advisory lock for a linear hash chain (simple, documented throughput trade-off).
