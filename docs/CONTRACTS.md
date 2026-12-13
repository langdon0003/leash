<!-- nexxo-fp: 4ac88cad -->
# Leash: build contracts for parallel agents

Leash is a VND wallet that lets a person give an AI agent a **spending mandate**:
a budget, a per-payment limit, a merchant allow-list, an expiry and a recurring rule.
The budget is moved into a dedicated ledger account when the mandate is created, so an agent
**cannot** overspend: the ledger, not a prompt or an if-statement, is the limit.
Payments outside the policy wait for the human to approve them with a passkey.

Read `AGENTS.md` first (fingerprints, agent-log, commit marks). Read the relevant guide in
`node_modules/next/dist/docs/` before writing Next.js code (Next 16: `params` is a Promise,
`cookies()` is async, middleware is `proxy.ts`).

## Ground rules

- Money = `bigint` VND (`src/lib/money.ts`). Over HTTP, amounts are decimal **strings**. Parse with `parseAmount`, read DB values with `toMoney`. Never `Number()` money.
- SQL through `src/lib/db.ts` only: `query(text, params)` and `tx(async t => t.query(...))`. Pass money params as strings and cast in SQL (`$1::bigint`).
- Error body everywhere: `{ "error": { "code": "snake_case", "message": "human text" } }`.
- Response JSON money fields are strings. Use `JSON.stringify(x, jsonMoney)` or convert by hand.
- Do not edit files you do not own. If you need a change in a shared file (`db/schema.sql`, `src/lib/*`, `src/core/merchants.ts`, `package.json`), stop and put the exact change in your final report.
- Fingerprint placeholder: write `nexxo-fp: FP` as the first-line comment, then run `scripts/fp.sh --fix <files>`. Check with `scripts/fp.sh --check`.
- Do not run `git commit`. The orchestrator commits per agent.
- Tests: `npm test` (real Postgres at `postgres://localhost/leash_test`, Postgres 17 is running locally; binaries in `/opt/homebrew/opt/postgresql@17/bin`). Each test file starts with `beforeAll(resetDb)` from `tests/helpers.ts` and `afterAll(closeDb)`.

## Module contracts (signatures are fixed; code against them even before they exist)

### src/core/ledger.ts (owner: LEDGER)
```ts
export type Leg = { accountId: string; amount: bigint };          // signed; + = money into account
export class LedgerError extends Error { code: "insufficient_funds" | "unbalanced" | "invalid" }
// Must be called inside tx(). Takes pg_advisory_xact_lock(42) (global write lock, keeps the hash chain linear),
// checks legs sum to 0, checks non-funding accounts stay >= 0 (throws LedgerError insufficient_funds),
// assigns seq = max+1, computes hash = sha256(prev_hash + canonicalJson({seq,id,kind,memo,refId,createdAt,legs sorted})).
export async function post(t: Tx, input: { kind: string; memo?: string; refId?: string; legs: Leg[] }): Promise<{ id: string; seq: bigint; hash: string }>;
export async function balanceOf(t: Tx | null, accountId: string): Promise<bigint>;
export async function createAccount(t: Tx, a: { kind: "wallet" | "mandate"; userId: string; name: string }): Promise<string>;
export async function walletOf(t: Tx | null, userId: string): Promise<string>;   // the user's wallet account id (create on first use)
export async function fundingAccount(t: Tx | null): Promise<string>;
export async function history(accountIds: string[], limit?: number): Promise<Array<{ id: string; seq: string; kind: string; memo: string; refId: string | null; createdAt: string; hash: string; legs: Array<{ accountId: string; accountName: string; amount: string }> }>>;
export async function verifyChain(): Promise<{ ok: boolean; checked: number; firstBadSeq: string | null }>;
```

### src/core/idempotency.ts (owner: LEDGER)
```ts
// One DB transaction: INSERT key row (ON CONFLICT DO NOTHING) -> run fn -> store response -> COMMIT.
// Concurrent duplicate blocks on the PK until the first commits, then replays.
// Same key + different body hash -> 422 idempotency_key_reused. Business errors (4xx) are stored and replayed too.
export async function idempotent(scope: string, key: string, body: unknown,
  fn: (t: Tx) => Promise<{ status: number; body: unknown }>): Promise<{ status: number; body: unknown; replayed: boolean }>;
export function readIdempotencyKey(req: Request): string | null;  // "Idempotency-Key" header, 8..128 chars [A-Za-z0-9_-]
```

### src/core/invariants.ts (owner: LEDGER)
```ts
export async function runInvariants(): Promise<Array<{ name: string; ok: boolean; detail: string }>>;
// sum of all entries = 0; every transaction sums to 0; no non-funding account < 0; hash chain verifies;
// every mandate account balance = budget - completed payments - released; every completed payment_request has exactly one ledger tx.
```

### src/auth/session.ts (owner: AUTH)
```ts
export type User = { id: string; email: string };
export async function getUser(): Promise<User | null>;          // reads __Host-leash / leash cookie (next/headers)
export async function createSession(userId: string): Promise<void>; // sets cookie
export async function destroySession(): Promise<void>;
export function unauthorized(): Response;                        // 401 JSON error
export function checkOrigin(req: Request): Response | null;     // CSRF: returns 403 Response if Origin mismatches, else null
```

### src/auth/stepup.ts (owner: AUTH)
```ts
// WebAuthn step-up bound to one subject (a payment_request id). userVerification "required".
export async function stepUpOptions(userId: string, subjectId: string): Promise<PublicKeyCredentialRequestOptionsJSON>;
export async function verifyStepUp(userId: string, subjectId: string, response: AuthenticationResponseJSON): Promise<boolean>;
```

### src/core/mandates.ts and src/core/payments.ts (owner: AGENTS)
```ts
export type MandateInput = { agentName: string; purpose: string; budget: bigint; perPaymentLimit: bigint;
  allowedMerchants: string[]; allowRecurring: boolean; expiresAt: Date };
export async function createMandate(userId: string, input: MandateInput, idemKey: string): Promise<{ status: number; body: unknown }>; // body includes apiKey ONCE
export async function listMandates(userId: string): Promise<MandateView[]>;      // lazily expires past-due mandates (releases funds)
export async function revokeMandate(userId: string, mandateId: string): Promise<MandateView>; // releases remaining budget to wallet
export async function mandateForApiKey(bearer: string): Promise<MandateRow | null>;
// Policy decision for an agent payment, in order:
//  mandate not active/expired -> declined (mandate_inactive)
//  amount > remaining budget -> declined (insufficient_budget)
//  merchant not in allow-list -> pending_approval (merchant_not_allowed)
//  amount > per-payment limit -> pending_approval (over_per_payment_limit)
//  recurring && !allowRecurring -> pending_approval (recurring_not_allowed)
//  else -> completed (within_policy): ledger post mandate account -> merchant account
export async function requestPayment(mandate: MandateRow, input: { merchantId: string; amount: bigint; description: string; recurring: boolean }, idemKey: string): Promise<{ status: number; body: unknown; replayed: boolean }>;
export async function approvePayment(userId: string, requestId: string): Promise<PaymentRequestView>; // only after verifyStepUp; re-checks budget
export async function declinePayment(userId: string, requestId: string): Promise<PaymentRequestView>;
```

## HTTP API

Session routes need the cookie and pass `checkOrigin` on mutations. Money-moving POSTs need `Idempotency-Key`.

| Route | Owner | Notes |
|---|---|---|
| `POST /api/auth/otp/request` `{email}` | AUTH | always 200 (no account enumeration); rate limited |
| `POST /api/auth/otp/verify` `{email, code}` | AUTH | creates user + wallet on first verify; sets session; returns `{hasPasskey}` |
| `POST /api/auth/passkey/register/options` , `/verify` | AUTH | session required |
| `POST /api/auth/passkey/login/options` , `/verify` | AUTH | discoverable credentials (usernameless) |
| `POST /api/auth/logout` | AUTH | |
| `GET /api/me` | AUTH | `{ user, passkeys: [{id,name,createdAt}] }` |
| `GET /api/wallet` | LEDGER | `{ walletBalance, lockedInMandates, total }` strings |
| `POST /api/wallet/topup` `{amount}` | LEDGER | demo funding: funding -> wallet; max 50,000,000 per call |
| `GET /api/wallet/history` | LEDGER | ledger history for wallet + user's mandate accounts |
| `GET /api/invariants` | LEDGER | public; `runInvariants()` |
| `POST /api/demo/chaos` | LEDGER | session; fires 50 concurrent topups of 1,000 VND with ONE key; returns `{sent, applied, replayed, balanceBefore, balanceAfter}` |
| `GET/POST /api/mandates`, `POST /api/mandates/[id]/revoke` | AGENTS | |
| `GET /api/payment-requests?status=` | AGENTS | user's requests across mandates |
| `POST /api/payment-requests/[id]/approve/options`, `/approve/verify`, `/decline` | AGENTS | uses stepup |
| `GET /api/merchants` | AGENTS | |
| `GET /api/v1/mandate`, `GET /api/v1/merchants`, `POST /api/v1/payments` | AGENTS | agent API, `Authorization: Bearer lsh_...` |
| `/api/mcp` | AGENTS | MCP (mcp-handler, streamable HTTP), Bearer agent key; tools `get_mandate`, `list_merchants`, `pay` |
| `POST /api/demo/agent-run` `{mandateId}` | EVALS | session; runs the scripted red-team agent against that mandate via the real agent API; returns scenario results |

Agent payment response: `{ id, status, decisionReason, amount, merchantId, remainingBudget }`, HTTP 201 completed, 202 pending_approval, 402 declined.

## Pages

| Path | Owner |
|---|---|
| `/login` (passkey button + conditional autofill, "email me a code" fallback, add-passkey prompt) | AUTH |
| `/` landing (pitch + sign-in CTA), `/app` dashboard (balances, top-up, chaos button, history with entry drill-down), `/app/agents` list, `/app/agents/new`, `/app/agents/[id]` (key shown once, revoke, payments), `/app/approvals` (approve with passkey), `/invariants` (public) | UI |
| `/evals` (public: last red-team run results + how to run) | EVALS |

UI talks to the API only through `fetch` with the routes above.
