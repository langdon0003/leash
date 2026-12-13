#!/usr/bin/env bash
# nexxo-fp: d4fb7e0e
# End-to-end smoke test against a running deployment.
# Usage: BASE_URL=https://leash.example.com scripts/smoke.sh   (default http://localhost:3000)
set -euo pipefail
BASE_URL="${BASE_URL:-http://localhost:3000}"
BASE_URL="${BASE_URL%/}"
fail=0
check() { # name, expected status, actual status
  if [[ "$3" == "$2" ]]; then echo "ok   $1 ($3)"; else echo "FAIL $1: expected $2, got $3"; fail=1; fi
}
status() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

check "landing page" 200 "$(status "$BASE_URL/")"
check "evals page" 200 "$(status "$BASE_URL/evals")"

inv=$(curl -s -w '\n%{http_code}' "$BASE_URL/api/invariants")
check "invariants endpoint" 200 "$(tail -n1 <<<"$inv")"
body=$(sed '$d' <<<"$inv")
if grep -q '"ok":false' <<<"$body" || ! grep -q '"ok":true' <<<"$body"; then echo "FAIL invariants not all ok: $body"; fail=1; else echo "ok   all invariants hold"; fi

check "otp request (always 200)" 200 "$(status -X POST -H 'content-type: application/json' -H "origin: $BASE_URL" \
  --data '{"email":"smoke-test@example.invalid"}' "$BASE_URL/api/auth/otp/request")"

check "agent API without key" 401 "$(status -X POST -H 'content-type: application/json' -H 'idempotency-key: smoke-0000001' \
  --data '{"merchantId":"saigon-power","amount":"1000","description":"smoke","recurring":false}' "$BASE_URL/api/v1/payments")"
check "agent API with forged key" 401 "$(status -H 'authorization: Bearer lsh_forged' "$BASE_URL/api/v1/mandate")"
check "user API without session" 401 "$(status "$BASE_URL/api/wallet")"

[[ $fail == 0 ]] && echo "smoke: all checks passed"
exit $fail
