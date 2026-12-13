<!-- nexxo-fp: 3a6cd429 -->
# UI cleanup: exact API types, no normalisers

- Tool / model: Claude Code (Agent SDK subagent) / Claude Opus 5.5
- Task: replace speculative normalisers in the UI with exact types matching the real API routes; use GET /api/mandates/[id] on the agent page; show the red-team attack column; show the verified approval outcome (incl. "declined"); move red-team mandates into a collapsed section on the agents list.

## Files changed
- src/lib/api-client.ts: removed asList, toMandate, toPaymentRequest, toHistoryTx, pick/str; added response types (Mandate/PaymentRequest/RedTeamReport re-used from server view types via type-only imports); big() narrowed to wire types.
- src/app/app/page.tsx, src/app/app/agents/page.tsx, src/app/app/agents/[id]/agent-detail.tsx, src/app/app/agents/new/page.tsx, src/app/app/approvals/page.tsx, src/app/invariants/panel.tsx
- src/components/format.ts (reason codes = server DecisionReason), src/components/ui.tsx (StatusBadge typed to real statuses), src/components/use-api.ts (dropped unused `at`).

## Checks
- Shapes verified by reading every route in src/app/api and the core view types.
- `npx tsc --noEmit` clean, `npx eslint src/app src/components src/lib` clean, `scripts/fp.sh --check` ok.
- curl 200 on /app, /app/agents, /app/agents/new, /app/agents/<id>, /app/approvals, /invariants (dev server on :3200).
