<!-- nexxo-fp: 14b3c62a -->
# Leash agent API

An agent gets one key, `lsh_...`, when its human creates a mandate. The key is shown once; Leash stores only its SHA-256.
It authorises spending from that mandate's budget and nothing else. Revoking the mandate stops the key at once.

Every request needs `Authorization: Bearer lsh_...`. Agent routes never accept browser cookies.

**Money:** VND as integer **strings** (`"150000"` = 150,000 đồng). VND has no decimals. JSON numbers are rejected.

## How a payment is decided

The rules run in this order. The first one that matches wins:

| Check | Result | HTTP |
|---|---|---|
| mandate revoked or expired | `declined` / `mandate_inactive` | 402 |
| amount > remaining budget | `declined` / `insufficient_budget` | 402 |
| merchant not on the allow-list | `pending_approval` / `merchant_not_allowed` | 202 |
| amount > per-payment limit | `pending_approval` / `over_per_payment_limit` | 202 |
| `recurring: true` and the mandate does not allow it | `pending_approval` / `recurring_not_allowed` | 202 |
| otherwise | `completed` / `within_policy` | 201 |

`pending_approval` means nothing has been paid. The human approves or rejects the request in the app with a passkey.
Approval checks the budget again. If the money is gone by then, the request is declined.
The budget lives in its own ledger account, so it can never be overspent, even under concurrent requests.

## REST (v1)

```bash
HOST=https://<host>
KEY=lsh_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx

# Your mandate: remaining budget, limits, allow-list, expiry
curl -s $HOST/api/v1/mandate -H "Authorization: Bearer $KEY"

# Merchants (allowed: true = payable without asking the human)
curl -s $HOST/api/v1/merchants -H "Authorization: Bearer $KEY"

# Pay. Use a new Idempotency-Key for each payment. Reuse the same key only to retry that payment.
curl -s -X POST $HOST/api/v1/payments \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -H "Idempotency-Key: electricity-2026-12" \
  -d '{"merchantId":"saigon-power","amount":"450000","description":"December electricity bill","recurring":false}'
# -> 201 {"id":"…","status":"completed","decisionReason":"within_policy","amount":"450000",
#         "merchantId":"saigon-power","remainingBudget":"550000","message":"Paid."}

# Check a request later, for example to see whether the human approved it
curl -s $HOST/api/v1/payments/<id> -H "Authorization: Bearer $KEY"
```

Errors use this body: `{"error":{"code":"snake_case","message":"…"}}`. Common codes:
`invalid_agent_key` (401), `idempotency_key_required`, `invalid_amount`, `unknown_merchant` (400), and
`idempotency_key_reused` (422: the same key was sent with a different body).
A replayed response carries the header `Idempotent-Replayed: true`.

## MCP

Endpoint: `https://<host>/api/mcp`. It uses Streamable HTTP and is stateless. Send the same Bearer key.

Tools:
- `get_mandate`: remaining budget, per-payment limit, allowed merchants, recurring rule, expiry.
- `list_merchants`: merchant ids, with `allowed` for this mandate.
- `pay({ merchant_id, amount, description, recurring?, idempotency_key })`: `amount` is a VND integer string.
  It returns the same body as `POST /api/v1/payments`.

### Claude Code

```bash
claude mcp add --transport http leash https://<host>/api/mcp --header "Authorization: Bearer lsh_..."
```

### Cursor (`~/.cursor/mcp.json` or `.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "leash": {
      "url": "https://<host>/api/mcp",
      "headers": { "Authorization": "Bearer lsh_..." }
    }
  }
}
```

### Clients that only support stdio

```json
{ "command": "npx", "args": ["-y", "mcp-remote", "https://<host>/api/mcp", "--header", "Authorization: Bearer lsh_..."] }
```

## Human-side routes (session cookie, same-origin)

`GET/POST /api/mandates`, `GET /api/mandates/[id]` (mandate and its payment requests), `POST /api/mandates/[id]/revoke`,
`GET /api/payment-requests?status=&mandateId=`, `POST /api/payment-requests/[id]/approve/options` then
`/approve/verify` (passkey step-up, then pay), `POST /api/payment-requests/[id]/decline`, `GET /api/merchants`.

`POST /api/mandates` needs an `Idempotency-Key` header. Body:
`{ agentName, purpose, budget: "1000000", perPaymentLimit: "300000", allowedMerchants: ["skyfly-air"], allowRecurring: false, expiresAt: "<ISO, ≤ 90 days>" }`.
It returns `201 { mandate, apiKey }`. A replay returns `apiKey: null`, because the plaintext key is never stored.
`approve/verify` returns `200 { request }`. Check `request.status`: it is `completed`, or `declined` if the budget
or the mandate ran out before approval.
