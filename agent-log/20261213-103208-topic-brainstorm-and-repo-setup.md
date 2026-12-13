<!-- nexxo-fp: 8415e80a -->
# Topic brainstorm + repo setup

- **Tool / model:** Claude Code / claude-opus-5-5 (orchestrator) + 3 parallel general-purpose subagents (claude-opus-5-5)
- **Task:** Brainstorm novel angles for the 4 test topics from 3 lenses (emerging-market product, ledger/systems engineering, CTO reviewer), pick the most distinctive feasible one. Init repo with AGENTS.md, candidate code, fingerprint helper.
- **Files changed:** AGENTS.md, CLAUDE.md (points to AGENTS.md), scripts/fp.sh, this log.
- **How checked:** candidate code verified with a Luhn check script (16 digits, checksum 0 mod 10). `scripts/fp.sh src/ledger.ts` reproduces SHA-256 prefix independently computed with shasum. Brainstorm outputs compared side by side; 2 of 3 lenses independently converged on card-style authorize/capture holds over a double-entry ledger.
