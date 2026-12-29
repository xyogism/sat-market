-- =============================================================================
-- Migration 014: exchange_links (read-only API keys for crypto exchanges, primary exchange)
-- =============================================================================
-- Safe to run more than once. The same statements are at the bottom of db/init.sql
-- (fresh installs). To apply by hand on an existing database:
--
--   docker compose exec -T db psql -U satmarket < db/migrations/014_exchange_links.sql
--   (rig: docker compose -f docker-compose.yml -f docker-compose.dev.yml exec -T db psql -U satmarket < db/migrations/014_exchange_links.sql)
--
-- exchange_links: ONE row per (user, exchange), the generic home of the exchange connectors
-- (Coinbase, Kraken, Binance, Gemini, Bitstamp; web/src/lib/exchanges/).
--   key_enc / secret_enc / extra_enc   the pasted API key, secret and the optional third field
--                     (passphrase / customer id / label), each AES-256-GCM "v1.<b64url>" bound to the user AND the
--                     purpose (AAD "user:<uuid>|exchange.key:<exchange>" / "exchange.secret:<exchange>" / "exchange.extra:<exchange>"),
--                     like strike_links.key_enc and plaid_items.access_token_enc. Never returned by any route, never logged.
--   key_last4         the last 4 characters of the key (the only part ever shown).
--   scopes            the permissions the exchange reported for the key at link time (names only), e.g. ["can_view"].
--   status            ok | invalid_key | unsafe_key | error | unlinked   (+ error_code: a code of ours, never the exchange's text)
--   cursor            incremental-sync state per connector, e.g. {"since": 1760000000}
--   sources           per source: { state, count, message, at } of the last sync (drives "needs attention")
--   balances          what the exchange last reported ({ btcSats, fiat: { USD: "12.30" } })
--   is_primary        the user's PRIMARY exchange for buying, selling and trading BTC (a preference; nothing trades).
--                     At most one per user (partial unique index below).
--   fee_pct           the user's own fee assumption for that exchange in percent (NULL = the app's default).
-- A row with key_enc NULL (status 'unlinked') is a PREFERENCE-ONLY row: it lets the user pick Strike (whose key lives
-- in strike_links, unchanged), River or Cash App (CSV only) as primary without a key.
-- The imported movements themselves live in exchange_accounts / exchange_txs (client_id '<exchange>-api',
-- source '<exchange>-api', external ids '<exchange>:<kind>:<id>'), so the Timeline, NECTA Map, wealth map and
-- categorizer read them like any other exchange.
-- =============================================================================

CREATE TABLE IF NOT EXISTS exchange_links (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    exchange_id     TEXT NOT NULL,
    label           TEXT NOT NULL DEFAULT '',
    key_enc         TEXT,
    secret_enc      TEXT,
    extra_enc       TEXT,
    key_last4       TEXT,
    scopes          JSONB NOT NULL DEFAULT '[]'::jsonb,
    status          TEXT NOT NULL DEFAULT 'ok',
    error_code      TEXT,
    cursor          JSONB NOT NULL DEFAULT '{}'::jsonb,
    sources         JSONB NOT NULL DEFAULT '{}'::jsonb,
    balances        JSONB,
    last_synced_at  TIMESTAMPTZ,
    last_attempt_at TIMESTAMPTZ,
    is_primary      BOOLEAN NOT NULL DEFAULT false,
    fee_pct         NUMERIC(6, 3),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, exchange_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS exchange_links_one_primary ON exchange_links (user_id) WHERE is_primary;
CREATE INDEX IF NOT EXISTS exchange_links_due_idx ON exchange_links (last_attempt_at) WHERE key_enc IS NOT NULL;
