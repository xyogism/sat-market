-- =============================================================================
-- Migration 005: user accounts, encrypted server-side storage, unified timeline
-- =============================================================================
-- Safe to run more than once (IF NOT EXISTS everywhere). The same statements
-- are at the bottom of db/init.sql, so fresh installs get them automatically.
-- On an EXISTING database apply this file by hand (takes a second):
--
--   docker compose exec -T db psql -U satmarket < db/migrations/005_accounts.sql
--
-- What it adds:
--   * Sign-in (Better Auth, see web/src/lib/auth/server.ts): users, sessions,
--     auth_accounts (password hashes; NOT bank accounts), verifications
--     (magic-link tokens, hashed), passkeys (WebAuthn public keys).
--   * The user's data, every row scoped by user_id (ON DELETE CASCADE: deleting
--     the user deletes everything): plaid_items, bank_accounts, bank_uploads,
--     transactions, wallets, wallet_txs, exchange_accounts, exchange_txs,
--     labels, transfer_links, user_settings.
--   * Columns ending in _enc are AES-256-GCM ciphertext ("v1.<base64url>")
--     made with DATA_ENCRYPTION_KEY, which is NOT in the database
--     (web/src/lib/server/crypto.ts). Columns ending in _hmac are keyed hashes
--     (blind indexes) for matching/uniqueness without the clear value.
--   * Exchange API keys are never stored.
-- =============================================================================

-- gen_random_uuid() is built in since Postgres 13.

-- ---- Sign-in (Better Auth's tables, snake_case) ------------------------------

CREATE TABLE IF NOT EXISTS users (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name           TEXT NOT NULL,
    email          TEXT NOT NULL UNIQUE,
    email_verified BOOLEAN NOT NULL DEFAULT false,
    image          TEXT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    token       TEXT NOT NULL UNIQUE,
    expires_at  TIMESTAMPTZ NOT NULL,
    ip_address  TEXT,
    user_agent  TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON sessions (user_id);

-- Sign-in methods per user ("credential" = e-mail + password, hashed with scrypt).
CREATE TABLE IF NOT EXISTS auth_accounts (
    id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id                  UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    account_id               TEXT NOT NULL,
    provider_id              TEXT NOT NULL,
    access_token             TEXT,
    refresh_token            TEXT,
    id_token                 TEXT,
    access_token_expires_at  TIMESTAMPTZ,
    refresh_token_expires_at TIMESTAMPTZ,
    scope                    TEXT,
    password                 TEXT,
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auth_accounts_user_id_idx ON auth_accounts (user_id);

-- Short-lived tokens (magic links, password resets, passkey challenges).
CREATE TABLE IF NOT EXISTS verifications (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    identifier  TEXT NOT NULL,
    value       TEXT NOT NULL,
    expires_at  TIMESTAMPTZ NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS verifications_identifier_idx ON verifications (identifier);

-- WebAuthn credentials: only the PUBLIC key is stored (the private key never leaves the device).
CREATE TABLE IF NOT EXISTS passkeys (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name          TEXT,
    public_key    TEXT NOT NULL,
    credential_id TEXT NOT NULL,
    counter       INTEGER NOT NULL,
    device_type   TEXT NOT NULL,
    backed_up     BOOLEAN NOT NULL,
    transports    TEXT,
    aaguid        TEXT,
    created_at    TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS passkeys_user_id_idx ON passkeys (user_id);
CREATE INDEX IF NOT EXISTS passkeys_credential_id_idx ON passkeys (credential_id);

-- ---- Banks -------------------------------------------------------------------

-- One Plaid Item = one bank login. The access token is encrypted.
CREATE TABLE IF NOT EXISTS plaid_items (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id          UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    plaid_item_id    TEXT NOT NULL UNIQUE,
    institution_id   TEXT,
    institution_name TEXT NOT NULL,
    access_token_enc TEXT NOT NULL,
    cursor           TEXT,                            -- /transactions/sync cursor (opaque)
    status           TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'login_required', 'error')),
    error_code       TEXT,                            -- Plaid error code of the last failure
    history_complete BOOLEAN NOT NULL DEFAULT false,
    last_synced_at   TIMESTAMPTZ,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS plaid_items_user_idx ON plaid_items (user_id);

-- Accounts of a Plaid Item (checking, card, loan...). Only the last digits (mask), never full numbers.
CREATE TABLE IF NOT EXISTS bank_accounts (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    plaid_item_id     UUID NOT NULL REFERENCES plaid_items (id) ON DELETE CASCADE,
    plaid_account_id  TEXT NOT NULL,
    name              TEXT,
    mask              TEXT,
    type              TEXT NOT NULL,                  -- depository, credit, loan, investment, other
    subtype           TEXT,
    current_balance   NUMERIC(16, 2),
    available_balance NUMERIC(16, 2),
    iso_currency      TEXT,
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (plaid_item_id, plaid_account_id)
);
CREATE INDEX IF NOT EXISTS bank_accounts_user_idx ON bank_accounts (user_id);

-- Uploaded bank/card spreadsheets: the cells (encrypted: exports often carry
-- account numbers in their header) plus the column mapping the user confirmed.
CREATE TABLE IF NOT EXISTS bank_uploads (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    client_id     TEXT NOT NULL,                      -- the id the browser uses for it
    name          TEXT NOT NULL,
    grid_enc      TEXT NOT NULL,
    mapping       JSONB NOT NULL,
    format        JSONB NOT NULL,
    notes         JSONB NOT NULL DEFAULT '[]',
    plaid_item_id UUID REFERENCES plaid_items (id) ON DELETE SET NULL,   -- "same account as this linked bank"
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, client_id)
);

-- Every bank / card transaction, from Plaid or a spreadsheet, normalized:
-- amount_usd is + for money IN and - for money OUT (Plaid's own sign is the opposite).
CREATE TABLE IF NOT EXISTS transactions (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    source            TEXT NOT NULL CHECK (source IN ('plaid', 'upload')),
    external_id       TEXT NOT NULL,                  -- Plaid transaction_id, or "<upload id>:<row>"
    plaid_item_id     UUID REFERENCES plaid_items (id) ON DELETE CASCADE,
    bank_account_id   UUID REFERENCES bank_accounts (id) ON DELETE CASCADE,
    upload_id         UUID REFERENCES bank_uploads (id) ON DELETE CASCADE,
    date              DATE NOT NULL,
    amount_usd        NUMERIC(16, 2) NOT NULL,
    iso_currency      TEXT,
    pending           BOOLEAN NOT NULL DEFAULT false,
    description       TEXT,                           -- merchant / description as the bank sent it
    category          TEXT,                           -- Plaid personal_finance_category.primary, or the sheet's
    category_detailed TEXT,
    account_kind      TEXT,                           -- depository, credit, loan, investment, other
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, source, external_id)
);
CREATE INDEX IF NOT EXISTS transactions_user_date_idx ON transactions (user_id, date);

-- ---- Bitcoin -----------------------------------------------------------------

-- Watch-only wallets. input_enc = the addresses / xpubs / descriptors (encrypted);
-- private keys are refused before they get here.
CREATE TABLE IF NOT EXISTS wallets (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id          UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    client_id        TEXT NOT NULL,                   -- the id the browser uses for it
    name             TEXT NOT NULL,
    kind             TEXT NOT NULL CHECK (kind IN ('address', 'xpub', 'descriptor', 'mixed')),
    input_enc        TEXT NOT NULL,
    gap_limit        INTEGER NOT NULL DEFAULT 20,
    resolved_scripts JSONB,                           -- detected script type per xpub (no key material)
    balance_sats     BIGINT,
    scan_enc         TEXT,                            -- last scan: used addresses, stats (encrypted)
    scanned_at       TIMESTAMPTZ,
    added_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, client_id)
);

-- Cached chain data per wallet: tx_enc = the transaction trimmed to [address, sats]
-- per input/output (encrypted); net_sats = the wallet's own balance change.
CREATE TABLE IF NOT EXISTS wallet_txs (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    wallet_id  UUID NOT NULL REFERENCES wallets (id) ON DELETE CASCADE,
    txid_hmac  TEXT NOT NULL,
    tx_enc     TEXT NOT NULL,
    time       TIMESTAMPTZ,                           -- block time; NULL while unconfirmed
    height     INTEGER,
    net_sats   BIGINT NOT NULL,
    fee_sats   BIGINT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (wallet_id, txid_hmac)
);
CREATE INDEX IF NOT EXISTS wallet_txs_user_idx ON wallet_txs (user_id, time);
CREATE INDEX IF NOT EXISTS wallet_txs_hmac_idx ON wallet_txs (user_id, txid_hmac);

-- Exchange accounts (CSV or read-only API imports). API keys are NOT stored.
CREATE TABLE IF NOT EXISTS exchange_accounts (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    client_id    TEXT NOT NULL,                       -- the id the browser uses for it
    name         TEXT NOT NULL,
    source       TEXT NOT NULL,                       -- kraken-api, coinbase-csv, strike-csv, river-csv...
    balance_sats BIGINT,
    imported_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, client_id)
);

-- One BTC movement on an exchange (buy, sell, deposit, withdrawal...). sats is
-- the signed change of the BTC balance, fees included; usd what the exchange reported.
CREATE TABLE IF NOT EXISTS exchange_txs (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id             UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    exchange_account_id UUID NOT NULL REFERENCES exchange_accounts (id) ON DELETE CASCADE,
    external_id         TEXT NOT NULL,
    time                TIMESTAMPTZ NOT NULL,
    kind                TEXT NOT NULL,
    sats                BIGINT NOT NULL,
    fee_sats            BIGINT NOT NULL DEFAULT 0,
    usd                 NUMERIC(16, 2),
    txid_enc            TEXT,
    txid_hmac           TEXT,
    note                TEXT,
    UNIQUE (exchange_account_id, external_id)
);
CREATE INDEX IF NOT EXISTS exchange_txs_user_idx ON exchange_txs (user_id, time);
CREATE INDEX IF NOT EXISTS exchange_txs_hmac_idx ON exchange_txs (user_id, txid_hmac) WHERE txid_hmac IS NOT NULL;

-- ---- Labels, matched transfers, settings -------------------------------------

-- The user's label on a movement. The key (a txid, "ex:<account>:<entry>" or
-- "bank:<id>") is encrypted; key_hmac makes it unique and findable.
CREATE TABLE IF NOT EXISTS labels (
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    key_hmac   TEXT NOT NULL,
    key_enc    TEXT NOT NULL,
    label      TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, key_hmac)
);

-- Pairs of movements that are ONE transfer between the user's own accounts
-- (bank -> bank, bank -> exchange, exchange -> wallet, wallet -> exchange,
-- wallet -> wallet). status: auto (found by matching, recomputed), confirmed
-- (an auto pair the user approved), manual (linked by the user), rejected
-- (the user unlinked it: never auto-matched again).
CREATE TABLE IF NOT EXISTS transfer_links (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    from_kind  TEXT NOT NULL CHECK (from_kind IN ('bank', 'exchange', 'wallet')),
    from_id    UUID NOT NULL,
    to_kind    TEXT NOT NULL CHECK (to_kind IN ('bank', 'exchange', 'wallet')),
    to_id      UUID NOT NULL,
    status     TEXT NOT NULL CHECK (status IN ('auto', 'confirmed', 'manual', 'rejected')),
    method     TEXT NOT NULL,                         -- txid, amount, keyword+amount, manual
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, from_kind, from_id, to_kind, to_id)
);
CREATE INDEX IF NOT EXISTS transfer_links_user_idx ON transfer_links (user_id);

-- Calculator inputs, debt plans, saved scenarios, bank-review choices, NECTA settings (JSON per key).
CREATE TABLE IF NOT EXISTS user_settings (
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    key        TEXT NOT NULL CHECK (key IN ('calculator', 'debts', 'scenarios', 'bank', 'necta')),
    value      JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, key)
);
