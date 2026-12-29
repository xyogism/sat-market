-- 052: Polymarket, watch-only (patch 70). Idempotent. The same statements are at the bottom of db/init.sql.
--   docker compose exec -T db psql -U satmarket < db/migrations/052_polymarket.sql
-- The link itself needs no new table: it is an exchange_links row with exchange_id 'polymarket' whose key slot holds the
-- user's PUBLIC Polymarket wallet address (encrypted like every key, AAD "user:<uuid>|exchange.key:polymarket"; only
-- key_last4 is ever shown). Its activity is stored like any connector's rows: exchange_accounts / exchange_txs with
-- client_id and source 'polymarket-api', one USDC leg per activity row (asset 'USDC', external id
-- 'polymarket:<TYPE>:<tx hash>:<token or condition id>[:<side>]', so a re-sync updates instead of adding).
--   polymarket_positions  the positions snapshot of the last sync (replaced whole each time; nothing is keyed on it):
--     status        open / closed
--     title         the market's public title, outcome its outcome name ("Yes"); scrubbed like other notes
--     size          shares; avg_price / cur_price per share (USDC); initial_value / current_value USDC
--     cash_pnl      an open position's unrealized P&L (USDC); realized_pnl what was realized (USDC)
--     pnl_sats      P&L in sats: realized at the BTC close of the day it closed, an open one's at the sync day's price
--     closed_at     when a closed position closed; end_date the market's end date; redeemable as Polymarket says
CREATE TABLE IF NOT EXISTS polymarket_positions (
    user_id       UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    asset         TEXT NOT NULL,
    condition_id  TEXT,
    status        TEXT NOT NULL CHECK (status IN ('open', 'closed')),
    title         TEXT NOT NULL DEFAULT '',
    outcome       TEXT NOT NULL DEFAULT '',
    size          NUMERIC NOT NULL DEFAULT 0,
    avg_price     NUMERIC,
    cur_price     NUMERIC,
    initial_value NUMERIC,
    current_value NUMERIC,
    cash_pnl      NUMERIC,
    realized_pnl  NUMERIC,
    pnl_sats      BIGINT,
    closed_at     TIMESTAMPTZ,
    end_date      DATE,
    redeemable    BOOLEAN NOT NULL DEFAULT false,
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, asset)
);
CREATE INDEX IF NOT EXISTS polymarket_positions_user_idx ON polymarket_positions (user_id, status);
