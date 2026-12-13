<!-- nexxo-fp: bc08c4b2 -->
# Deploy to production

- **Tool / model:** Claude Code / claude-opus-5-5
- **Task:** Publish the repo on GitHub, provision Neon, set production env vars, attach leash.rustaceanx.com, deploy to Vercel, smoke-test, add the live URL to the README.
- **Files changed:** README.md (live URL), this log. No code changes.
- **Infra:** Vercel project `leash`, function region sin1; Neon `leash-db` (Free, sin1) via Vercel Marketplace; env vars DATABASE_URL (Neon), AUTH_SECRET (random 48 bytes), RESEND_API_KEY, EMAIL_FROM, WEBAUTHN_RP_ID, APP_ORIGIN, NEXT_PUBLIC_REPO_URL. Secrets are stored as Sensitive and never printed.
- **Pre-push check:** scanned all tracked files and the full history of main for keys, tokens, private keys, DB URLs with passwords, personal paths and emails. Only finding: author email in commits, rewritten to the GitHub noreply address before the first push (tree identical).
- **How checked:** `vercel deploy --prod` READY; build ran `db:migrate` against Neon (merchants seeded). On https://leash.rustaceanx.com: TLS cert from Let's Encrypt, HSTS on; /, /login, /app, /evals, /invariants return 200; /api/invariants ok=true; /api/me 401 without a session; /api/v1/mandate and /api/mcp 401 without an agent key; OTP request with a foreign Origin 403 bad_origin.
