-- =============================================================================
-- Migration 012: Strike (read-only API key) linked from /link
-- =============================================================================
-- Safe to run more than once. The same statements are at the bottom of
-- db/init.sql (fresh installs). To apply by hand on an existing database:
--
--   docker compose exec -T db psql -U satmarket < db/migrations/012_strike.sql
--   (rig: docker compose -f docker-compose.yml -f docker-compose.dev.yml exec -T db psql -U satmarket < db/migrations/012_strike.sql)
--
-- What it adds:
--   * strike_links: ONE row per user (the user's personal Strike account).
--       key_enc       the pasted read-only API key, AES-256-GCM "v1.<b64url>" bound to the user and the
--                     purpose (AAD "user:<uuid>|strike.api_key"), like plaid_items.access_token_enc.
--                     Never returned by any route, never logged.
--       key_last4     the last 4 characters (the only part ever shown).
--       status        ok | invalid_key | error (+ error_code, a code of ours, never Strike's text).
--       cursor        incremental-sync state, e.g. {"invoicesSince": "2026-10-01T00:00:00.000Z"}.
--       sources       per source (balances, invoices, receives, payouts, deposits, exchanges, payments):
--                     { state, count, message, at } of the last sync; drives "needs attention".
--       balances      what Strike last reported ({ btcSats, fiat: { USD: "12.30" } }).
--   * exchange_txs.time_approx: the time is when we first saw the record, not when it happened
--     (Strike's deposit list has no dates).
-- The imported movements themselves live in exchange_accounts / exchange_txs (client_id 'strike-api',
-- source 'strike-api', external ids 'strike:<kind>:<uuid>'), so the Timeline, NECTA Map, wealth map and
-- categorizer read them like any other exchange.
-- =============================================================================

CREATE TABLE IF NOT EXISTS strike_links (
    user_id         UUID PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    key_enc         TEXT NOT NULL,
    key_last4       TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'ok',
    error_code      TEXT,
    cursor          JSONB NOT NULL DEFAULT '{}'::jsonb,
    sources         JSONB NOT NULL DEFAULT '{}'::jsonb,
    balances        JSONB,
    last_synced_at  TIMESTAMPTZ,
    last_attempt_at TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE exchange_txs ADD COLUMN IF NOT EXISTS time_approx BOOLEAN NOT NULL DEFAULT false;
