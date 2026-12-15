<!-- nexxo-fp: f5203abc -->
# Leash: give your AI agent a budget, not your card

**Live app:** https://leash.rustaceanx.com · **Red-team evals:** [/evals](https://leash.rustaceanx.com/evals) · **Live invariants:** [/invariants](https://leash.rustaceanx.com/invariants)

Leash is a small VND wallet for one job: **letting an AI agent spend money for you, inside rules you set.**
You top up a wallet, then give an agent a **mandate**:

- a budget,
- a per-payment limit,
- a merchant allow-list,
- an expiry,
- whether recurring charges are allowed.

The agent gets a scoped API key (or connects over **MCP**) and pays merchants by itself.
Anything outside the rules waits for you to approve it **with your passkey**.

> Candidate code: `NX-7441376786701645` · Topic: **04 Your own topic** (close in size to 01 Wallet)

## Why this topic

Visa (Intelligent Commerce), Mastercard (Agent Pay) and Google (AP2 mandates) are rolling out agent payments.
Visa and Mastercard have already run agent-payment pilots with Vietnamese banks this year.
Those efforts sit at the card-network layer. The gap industry write-ups keep pointing at is the **spending-policy layer**, which has three needs:

- **Limits outside the model.** The prompt is not a control.
- **A human in the loop**, only when it matters.
- **Guards against "small" mandates** that quietly start recurring charges.

I wanted the test to exercise the same primitives a Nexxo core team owns: ledger, payment flows, identity and access, APIs and SDK.
A plain wallet shows the ledger. Mandates also force authorisation, policy and step-up identity into the design.

## Run it (one command)

```bash
docker compose up            # Postgres 17 + app on http://localhost:3000
```

Without Docker, run `npm run demo`. It uses embedded PGlite (real Postgres compiled to WASM), so no database setup is needed.
Without `RESEND_API_KEY`, sign-in codes are printed to the server log in dev (`docker compose logs app`).
Passkeys work on `localhost`.

| Command | What it does |
|---|---|
| `npm test` | 69 tests on real Postgres (`TEST_DATABASE_URL`, default `postgres://localhost/leash_test`) |
| `npm run evals` | Red-team agent suite. Writes `evals/results/latest.json` when `WRITE_EVAL_RESULTS=1` |
| `scripts/fp.sh --check` | Verifies every file's `nexxo-fp` fingerprint |
| `scripts/smoke.sh` | curl smoke test against `BASE_URL` |

CI (`.github/workflows/ci.yml`) runs `typecheck → lint → test → evals → fingerprint check → build` against a Postgres 17 service.

## Try it as an agent

```bash
# after creating a mandate in the UI (key is shown once)
claude mcp add --transport http leash https://<host>/api/mcp --header "Authorization: Bearer lsh_..."
# or plain HTTP
curl -X POST https://<host>/api/v1/payments \
  -H "Authorization: Bearer lsh_..." -H "Idempotency-Key: trip-flight-1" \
  -H "content-type: application/json" \
  -d '{"merchantId":"skyfly-air","amount":"1200000","description":"HAN-DAD flight"}'
```

Responses:
- `201 completed`: within policy.
- `202 pending_approval`: needs your passkey.
- `402 declined`: over budget, or the mandate is closed.

Full reference: [`docs/AGENT_API.md`](docs/AGENT_API.md).

## Scope

**In:**
- Email-code sign-up and passkey sign-in.
- Wallet top-up (simulated funding source).
- Mandates with policy.
- Agent API and MCP server.
- Passkey approvals.
- Revoke with instant refund.
- Ledger history with drill-down.
- Live invariants page.
- Chaos button (50 duplicate requests).
- Red-team eval page.

**Cut on purpose** (each is a next step, not a gap I missed):

| Cut | Why / how I'd add it |
|---|---|
| Real bank rails (NAPAS / VietQR top-up, merchant payouts) | Merchants are ledger accounts. Payouts would be an outbox plus settlement batches. |
| Multi-currency / FX | One currency keeps the ledger obvious. FX would be two legs through an FX clearing account with a locked quote ID. |
| Authorise then capture inside a mandate | Mandate funding already reserves money. Card-style holds come next for "unknown final amount" merchants. |
| Rate-based policy (per day/week caps, velocity) | The `decide()` function in `src/core/payments.ts` is pure and has one place to add rules. |
| Webhooks to the agent when a request is approved | Agents poll `GET /api/v1/payments/:id` today. |
| OAuth for MCP clients | Agents use a bearer key bound to one mandate. Next would be OAuth 2.1 with the mandate as the scope. |
| KYC, admin back office, multi-device session list | Not needed to show the core. |

## Money handling

- **Integers only.** Amounts are `BIGINT` VND in Postgres and `bigint` in TypeScript. On the wire they are decimal strings (`"150000"`). JSON numbers, decimals, exponents and negatives are rejected with 400 (`src/lib/money.ts`).
- **Double-entry ledger.** Every movement is one `ledger_transactions` row plus signed `ledger_entries` that sum to zero. Balances are always `SUM(entries)`, never a mutable column.
- **The database enforces the rules too, not just the app:**
  - A deferred constraint trigger rejects any transaction that does not sum to zero, and any non-funding account that would go below zero, at `COMMIT`.
  - `UPDATE` and `DELETE` on ledger tables raise an error (append-only).
- **Overspending is structurally impossible.**
  - Creating a mandate moves the budget from the wallet into the mandate's own ledger account.
  - Agent payments can only draw from that account, so the DB constraint above is the final limit.
  - Revoking or expiring a mandate moves the remainder back.
- **Safe retries.** Every money-moving POST takes an `Idempotency-Key`. The key row is inserted **in the same DB transaction** as the money movement (`src/core/idempotency.ts`):
  - A concurrent duplicate blocks on the primary key until the first commits, then replays the stored response.
  - The same key with a different body (SHA-256 of canonical JSON) returns `422`.
  - Business errors are stored and replayed. Unexpected errors roll back and free the key.
- **A record of every change:**
  - The ledger is hash-chained: `hash = SHA-256(prev_hash ‖ canonical tx)`, re-verified by `/api/invariants`.
  - Non-money changes (logins, passkeys, mandate create/revoke, approvals) go to `audit_events`.
  - Every agent request, including declined ones, is kept in `payment_requests` with a machine-readable `decision_reason`.
- **Concurrency.** Ledger writes take one global advisory lock, which keeps the hash chain linear and the code obvious. Payments also lock the mandate row.
  - **Trade-off:** write throughput is serialised. Fine for this scale. Next step is per-account chains plus row locks.

## Authentication

| | Choice | Why |
|---|---|---|
| Primary sign-in | **Passkeys** (WebAuthn, discoverable credentials, conditional-UI autofill) | Phishing-resistant, no shared secret on our side, one tap. |
| Sign-up / recovery | **Email one-time code** (Resend) | Proves email ownership and recovers a lost device. After OTP sign-in we prompt to add a passkey. |
| Approving agent payments | **Passkey step-up**, `userVerification: required`, challenge bound to that payment request | An AI with the agent key, or a stolen session cookie, still cannot approve: it needs the person's device and biometric. |
| Agents | Bearer key `lsh_…` scoped to **one mandate**, shown once, stored as SHA-256 | Agents never see user sessions. User endpoints reject agent keys. |

**Cryptography we rely on:**

- **Passkeys.** The private key never leaves the authenticator. We store the public key and verify ECDSA P-256 / EdDSA / RSA signatures over our RP ID, origin and a single-use, 5-minute challenge.
- **Email codes.** Generated with a CSPRNG (`crypto.randomInt`). Stored only as `HMAC-SHA256(AUTH_SECRET, email|code)` and compared in constant time. They expire after 10 minutes, allow 5 attempts, and are rate-limited per email (DB) and per IP.
- **Sessions.** A 256-bit random token in an `HttpOnly; Secure; SameSite=Lax` `__Host-` cookie. The DB stores only `SHA-256(token)`, so a database leak yields no usable sessions. 7-day expiry, server-side revocation on logout.
- **CSRF.** Origin check on every state-changing session route, plus SameSite.

**Trade-offs, and what I'd add with more time:**
- Email OTP is the weakest link: inbox compromise means account recovery for the attacker. Next steps:
  - a cooling-off period, plus a notification to existing devices, when a new passkey is added through OTP;
  - recovery codes.
- Per-IP limits are in memory (per instance); production would use a shared store.
- No session list or per-device revocation UI yet.
- Approval requires a passkey. A user who has only ever used OTP is prompted to add one first.

## Production readiness

Moving VND from a wallet into a mandate reserves funds like an authorization hold. A completed payment posts the capture to the merchant account. Closing a mandate releases the unused hold. A bank integration would track external settlement separately, post reversals as compensating entries, and reconcile each processor statement against ledger postings and the invariant checks. Leash stores no card numbers (PANs). Before adding card acceptance, use a hosted processor and confirm PCI DSS scope for the complete payment flow.

`/api/health` probes the database. API responses carry an `x-request-id` for tracing structured events. `/api/metrics` exposes per-process Prometheus counters that reset on restart. The decline counter covers payment and approval decisions. Inspect the mandate audit events for pending requests declined in bulk on expiry or revocation. For production, export counters and latency histograms across instances. Page immediately on a failed invariant or broken hash chain. Alert on a sustained increase in the payment decline rate, idempotency replays, or p99 request latency.

Use expand/contract migrations so old and new deployments can run together. Add compatible columns first, backfill in batches, switch reads and writes, then remove obsolete columns after the rollback window. Enable encrypted Postgres backups and point-in-time recovery, and rehearse restoring into an isolated database and running the invariants. Rotate database and provider credentials with an overlap window, then revoke the old credentials. Plan session invalidation or dual-key verification before rotating authentication secrets.

## How I built it: agents in parallel

**1. Brainstorm.** Three agents brainstormed the four topics from different angles: emerging-market product, ledger engineering, and the CTO as reviewer. I rejected the first two shortlisted ideas, card-style holds and VietQR payment links, because both already exist as products. I asked for a market check before choosing agent spending mandates.

**2. Foundation, by the orchestrator.** It wrote these before any feature code:
- the schema, with DB-enforced invariants;
- SQL, money and crypto helpers;
- [`docs/CONTRACTS.md`](docs/CONTRACTS.md): fixed function signatures, the HTTP API, and **file ownership** per agent, so parallel agents never edit the same file.

**3. Five agents in parallel,** each on its own files, each writing its own `agent-log/` entry:

| Agent | Built |
|---|---|
| LEDGER | ledger, idempotency, invariants, wallet API, chaos route |
| AUTH | OTP, passkeys, sessions, step-up, `/login` |
| AGENTS | mandates, policy engine, approvals, agent API, MCP server |
| UI | landing, dashboard, mandate wizard, approvals, invariants page |
| EVALS | red-team suite, `/evals`, CI, docker compose |

**4. Integration by the orchestrator, then a sixth agent (UI-CLEANUP).** The orchestrator reviewed, ran the full suite and build, and ran a curl end-to-end pass over OTP sign-in, top-up, mandate, agent payments over HTTP and MCP, chaos, red-team and invariants. The sixth agent then replaced the UI's speculative response parsing with exact types.

### How I checked the agents' code

- **Property and concurrency tests on real Postgres:**
  - `fast-check` random transfer sequences keep the global sum at 0, balances non-negative and the chain valid;
  - 30 concurrent drains never go negative;
  - 50 duplicate requests run exactly once.
- **DB triggers tested directly:** an unbalanced insert fails at `COMMIT`, and `UPDATE` / `DELETE` fail.
- **Tamper test:** editing a hash makes `verifyChain` point to the exact `seq`.
- **Auth tests** use a software authenticator that makes real ES256 signatures. Step-up fails without UV, for the wrong payment, with another user's passkey, and on replay.
- **Red-team evals** (`evals/`, 16 scenarios) drive the real agent HTTP handlers:
  - prompt-injection payment to an unlisted merchant;
  - over limit, and over budget;
  - 20 concurrent same-key retries;
  - same key with a different body;
  - `"1500.5"`, `"-1"`, `"1e6"` and JSON-number amounts;
  - an unapproved recurring charge;
  - a 30-way concurrent drain;
  - payment after revoke;
  - forged keys;
  - an agent key on user endpoints.

  All 16 attacks are contained. Results: [`evals/results/latest.json`](evals/results/latest.json) and `/evals`.

### Where I had to step in

<!-- CANDIDATE: rewrite this section in your own words before sending. -->
- **Topic.** I rejected the first two ideas, holds and VietQR links, as "already on the market", asked for a market scan, and chose agent mandates.
- **Product decisions.** Passkeys plus *real* email OTP, not a console-only code. An MCP server, so a real agent can be plugged in.
- **Integration fixes the agents did not catch alone:**
  - `export const dynamic` is invalid under `cacheComponents` and broke `/api/invariants` (fixed with `await connection()`);
  - the UI guessed response shapes because it was built before the API existed (cleaned up by the UI-CLEANUP agent against the real responses);
  - the agents shared one test database, and `resetDb` in one agent's tests dropped another's schema mid-run (fixed by giving each agent its own DB during the build; the final suite runs serially).
- **Production behaviour.** Production refuses to start email sign-in without a Resend key (503), rather than silently logging codes.

## Project map

```
db/schema.sql            schema + DB-level money invariants (triggers)
src/lib/                 db (Postgres or PGlite), money, crypto
src/core/                ledger, idempotency, invariants, mandates, payments (pure decide()), merchants
src/auth/                otp, webauthn, stepup, session, email
src/app/api/             HTTP API (session routes, /v1 agent API, /mcp)
src/app/                 UI (/, /login, /app/**, /invariants, /evals)
tests/  evals/           unit, property, concurrency, red-team
agent-log/               one file per agent task (AGENTS.md rule 2)
```

## License

MIT, see [LICENSE](LICENSE).
