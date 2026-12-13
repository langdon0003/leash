-- nexxo-fp: 734e2747
-- Leash schema. Idempotent: safe to run on every boot.
-- Money: BIGINT VND (VND has no minor unit). Never floats.


-- ───────────── identity ─────────────
CREATE TABLE IF NOT EXISTS users (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email       text NOT NULL UNIQUE CHECK (email = lower(email)),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS passkeys (
  id            text PRIMARY KEY,               -- WebAuthn credential id (base64url)
  user_id       uuid NOT NULL REFERENCES users(id),
  public_key    bytea NOT NULL,                 -- COSE public key
  counter       bigint NOT NULL DEFAULT 0,
  transports    text[] NOT NULL DEFAULT '{}',
  name          text NOT NULL DEFAULT 'Passkey',
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz
);
CREATE INDEX IF NOT EXISTS passkeys_user ON passkeys(user_id);

-- Single-use, short-lived WebAuthn challenges. purpose: register | login | approve
CREATE TABLE IF NOT EXISTS webauthn_challenges (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  challenge   text NOT NULL UNIQUE,
  purpose     text NOT NULL CHECK (purpose IN ('register','login','approve')),
  user_id     uuid REFERENCES users(id),
  subject_id  uuid,                             -- e.g. payment_request id for 'approve'
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);

-- Email one-time codes. Only an HMAC of the code is stored.
CREATE TABLE IF NOT EXISTS email_otps (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email       text NOT NULL,
  code_mac    text NOT NULL,                    -- HMAC-SHA256(secret, email|code), hex
  attempts    int  NOT NULL DEFAULT 0,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS email_otps_email ON email_otps(email, created_at DESC);

-- Sessions: cookie holds a random 256-bit token; DB holds only SHA-256(token).
CREATE TABLE IF NOT EXISTS sessions (
  token_hash  text PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL,
  revoked_at  timestamptz
);

-- ───────────── ledger ─────────────
-- kind: wallet (user money) | mandate (money locked for one agent) | merchant | funding (outside world; may go negative)
CREATE TABLE IF NOT EXISTS accounts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        text NOT NULL CHECK (kind IN ('wallet','mandate','merchant','funding')),
  user_id     uuid REFERENCES users(id),
  name        text NOT NULL,
  currency    text NOT NULL DEFAULT 'VND' CHECK (currency = 'VND'),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS accounts_user ON accounts(user_id);

-- One row per money movement. Append-only, hash-chained in seq order.
CREATE TABLE IF NOT EXISTS ledger_transactions (
  seq         bigint PRIMARY KEY,               -- gapless, assigned under a global advisory lock
  id          uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  kind        text NOT NULL,                    -- topup | mandate_fund | mandate_release | agent_payment
  memo        text NOT NULL DEFAULT '',
  ref_id      uuid,                             -- mandate / payment request this belongs to
  created_at  timestamptz NOT NULL,
  prev_hash   text NOT NULL,
  hash        text NOT NULL
);

-- Signed amounts: positive = money into the account. Each transaction sums to zero.
CREATE TABLE IF NOT EXISTS ledger_entries (
  id              bigserial PRIMARY KEY,
  transaction_id  uuid NOT NULL REFERENCES ledger_transactions(id),
  account_id      uuid NOT NULL REFERENCES accounts(id),
  amount          bigint NOT NULL CHECK (amount <> 0)
);
CREATE INDEX IF NOT EXISTS ledger_entries_account ON ledger_entries(account_id);
CREATE INDEX IF NOT EXISTS ledger_entries_tx ON ledger_entries(transaction_id);

-- DB-level guard 1: ledger is append-only.
CREATE OR REPLACE FUNCTION leash_forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'ledger is append-only: % on % is not allowed', TG_OP, TG_TABLE_NAME; END $$;
DROP TRIGGER IF EXISTS ledger_tx_append_only ON ledger_transactions;
CREATE TRIGGER ledger_tx_append_only BEFORE UPDATE OR DELETE ON ledger_transactions
  FOR EACH ROW EXECUTE FUNCTION leash_forbid_mutation();
DROP TRIGGER IF EXISTS ledger_entries_append_only ON ledger_entries;
CREATE TRIGGER ledger_entries_append_only BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION leash_forbid_mutation();

-- DB-level guard 2 (checked at COMMIT): every transaction balances,
-- and no non-funding account goes below zero.
CREATE OR REPLACE FUNCTION leash_check_entry() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s bigint; bal bigint; k text;
BEGIN
  SELECT coalesce(sum(amount),0) INTO s FROM ledger_entries WHERE transaction_id = NEW.transaction_id;
  IF s <> 0 THEN RAISE EXCEPTION 'unbalanced ledger transaction % (sum=%)', NEW.transaction_id, s; END IF;
  SELECT kind INTO k FROM accounts WHERE id = NEW.account_id;
  IF k <> 'funding' THEN
    SELECT coalesce(sum(amount),0) INTO bal FROM ledger_entries WHERE account_id = NEW.account_id;
    IF bal < 0 THEN RAISE EXCEPTION 'account % would go negative (%)', NEW.account_id, bal; END IF;
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS ledger_entries_check ON ledger_entries;
CREATE CONSTRAINT TRIGGER ledger_entries_check AFTER INSERT ON ledger_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION leash_check_entry();

-- ───────────── idempotency ─────────────
-- scope = 'user:<id>' or 'agent:<id>'. Row is inserted inside the same DB transaction
-- as the money movement, so a concurrent duplicate blocks on the PK until the first commits.
CREATE TABLE IF NOT EXISTS idempotency_keys (
  scope         text NOT NULL,
  key           text NOT NULL,
  request_hash  text NOT NULL,                  -- SHA-256 of canonical request body
  status_code   int,
  response      jsonb,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, key)
);

-- ───────────── agents & mandates ─────────────
CREATE TABLE IF NOT EXISTS merchants (
  id          text PRIMARY KEY,                 -- slug, e.g. 'skyfly-air'
  name        text NOT NULL,
  category    text NOT NULL,
  account_id  uuid NOT NULL REFERENCES accounts(id)
);

-- A mandate = a budget an agent may spend, backed by its own ledger account.
-- Creating it moves `budget` wallet -> mandate account, so overspending is structurally impossible.
CREATE TABLE IF NOT EXISTS mandates (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid NOT NULL REFERENCES users(id),
  agent_name          text NOT NULL,
  purpose             text NOT NULL,            -- human intent, e.g. "Pay utility bills"
  account_id          uuid NOT NULL UNIQUE REFERENCES accounts(id),
  budget              bigint NOT NULL CHECK (budget > 0),
  per_payment_limit   bigint NOT NULL CHECK (per_payment_limit > 0),
  allowed_merchants   text[] NOT NULL,          -- merchant ids; outside list => needs human approval
  allow_recurring     boolean NOT NULL DEFAULT false,
  expires_at          timestamptz NOT NULL,
  status              text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked','expired')),
  api_key_hash        text NOT NULL UNIQUE,     -- SHA-256 of the agent's bearer key
  api_key_prefix      text NOT NULL,            -- first chars, for display only
  created_at          timestamptz NOT NULL DEFAULT now(),
  closed_at           timestamptz
);
CREATE INDEX IF NOT EXISTS mandates_user ON mandates(user_id);

-- Every payment an agent asks for, approved or not.
-- status: completed | pending_approval | approved (then completed) | rejected | declined
CREATE TABLE IF NOT EXISTS payment_requests (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mandate_id        uuid NOT NULL REFERENCES mandates(id),
  merchant_id       text NOT NULL REFERENCES merchants(id),
  amount            bigint NOT NULL CHECK (amount > 0),
  description       text NOT NULL,
  recurring         boolean NOT NULL DEFAULT false,
  status            text NOT NULL CHECK (status IN ('completed','pending_approval','rejected','declined')),
  decision_reason   text NOT NULL,            -- machine-readable policy outcome, e.g. 'over_per_payment_limit'
  transaction_id    uuid REFERENCES ledger_transactions(id),
  created_at        timestamptz NOT NULL DEFAULT now(),
  decided_at        timestamptz,
  decided_by        uuid REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS payment_requests_mandate ON payment_requests(mandate_id, created_at DESC);

-- ───────────── audit ─────────────
-- Non-money changes (logins, passkeys, mandate create/revoke, approvals).
CREATE TABLE IF NOT EXISTS audit_events (
  id          bigserial PRIMARY KEY,
  at          timestamptz NOT NULL DEFAULT now(),
  actor       text NOT NULL,                    -- 'user:<id>' | 'agent:<mandate id>' | 'system'
  action      text NOT NULL,
  subject     text,
  data        jsonb NOT NULL DEFAULT '{}'
);
