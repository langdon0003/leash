<!-- nexxo-fp: 4ddd39ec -->
# AGENTS: mandates, payments, agent API, MCP

- Tool / model: Claude Code / claude-opus-5-5 (subagent "AGENTS")
- Task: build spending mandates (create/list/revoke/lazy expiry), agent payment policy + ledger posting,
  human approval with passkey step-up, agent REST API (v1), MCP endpoint, tests, docs/AGENT_API.md.

## Files
- src/core/mandates.ts, src/core/payments.ts, src/core/agent-auth.ts
- src/app/api/mandates/route.ts, mandates/[id]/route.ts, mandates/[id]/revoke/route.ts
- src/app/api/payment-requests/route.ts, [id]/approve/options, [id]/approve/verify, [id]/decline
- src/app/api/merchants/route.ts, src/app/api/v1/{mandate,merchants,payments,payments/[id]}/route.ts
- src/app/api/mcp/route.ts (mcp-handler 2.x + withMcpAuth, stateless)
- tests/mandates.test.ts, tests/payments.test.ts, docs/AGENT_API.md

## Checks
- `npm test` on real Postgres 17 (leash_test): all files green. Covers every policy branch, 40 concurrent
  random payments (sum completed <= budget, balance = budget - spent), 10x same idempotency key -> one payment,
  key reuse with a different body -> 422, revoke releases the exact remainder, lazy expiry, approval re-checks
  budget, other-user approve/decline -> 404, decline, MCP tools/list + pay through the route handler, runInvariants all ok.
- `npx tsc --noEmit` clean; eslint clean on owned files; `scripts/fp.sh` fingerprints filled.
