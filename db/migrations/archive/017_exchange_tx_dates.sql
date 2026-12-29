-- =============================================================================
-- Migration 017: exchange_tx_dates (dates for exchange rows that came without one)
-- =============================================================================
-- Safe to run more than once. The same statements are at the bottom of db/init.sql
-- (fresh installs). To apply by hand on an existing database:
--
--   docker compose exec -T db psql -U satmarket < db/migrations/017_exchange_tx_dates.sql
--
-- Strike's API lists deposits without a date (exchange_txs.time_approx: time = when first seen). A row here gives
-- one of them its real date: matched automatically (the Plaid "Strike" account's credit, the bank debit to Strike,
-- or a dated Strike CSV row) or set by hand on the Timeline. date_enc is encrypted JSON
-- {date: "YYYY-MM-DD", how: "auto" | "manual", source: "<where the date came from>", from?: "<bank:|exchange:><uuid>"}.
-- exchange_txs.time stays the first-seen time, so the next Strike sync never fights the override.

CREATE TABLE IF NOT EXISTS exchange_tx_dates (
    user_id        UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    exchange_tx_id UUID NOT NULL REFERENCES exchange_txs (id) ON DELETE CASCADE,
    date_enc       TEXT NOT NULL,
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, exchange_tx_id)
);
