<!-- nexxo-fp: def6a520 -->
# Integrate observability and logo workers

- **Tool / model:** Claude Code / claude-opus-5-5 (coordinator, via Orca orchestration)
- **Task:** Dispatch observability (Codex), logo/favicon (Cursor) and interview prep (Antigravity, outside the repo); review, integrate, commit, deploy.
- **Files changed:** src/components/logo.tsx (new mark; merged the duplicate src/app/logo.tsx into it), src/app/page.tsx and src/app/login/login-client.tsx (import path), this log.
- **Decisions:** approved Codex's thin src/proxy.ts on /api/:path* for request IDs, and one observe() call at the ledger insufficient_funds throw. One Logo component for the whole app instead of two marks.
- **How checked:** npm test 76/76 on real Postgres, tsc --noEmit, eslint, next build, scripts/fp.sh --check; production smoke test after deploy.
