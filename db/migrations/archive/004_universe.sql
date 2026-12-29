-- =============================================================================
-- Migration 004: the market-wide stock universe (all liquid US stocks + ETFs)
-- =============================================================================
-- Safe to run more than once (IF [NOT] EXISTS everywhere). The same statements
-- are at the bottom of db/init.sql, so fresh installs get them automatically.
-- On an EXISTING database apply this file by hand (takes a second):
--
--   docker compose exec -T db psql -U satmarket < db/migrations/004_universe.sql
--
-- What changes:
--   * `tickers` gets universe 'market' (picked by liquidity, see
--     worker/src/universeFilter.ts) next to 'sp500' and 'extra', plus kind
--     (stock / etf / adr), exchange, index tags, liquidity, whether it gets
--     1-minute bars, and the slowly fetched ticker details (SIC -> sector).
--   * `grouped_liquidity`: every symbol's close and dollar volume for the last
--     ~60 trading days (from the grouped daily endpoint), the input of the
--     liquidity filter. ~12,500 rows per day, pruned after ~4 months.
--   * `latest_quotes`: the latest snapshot price of tickers without 1-minute
--     bars (most of the market universe), one row per ticker.
-- =============================================================================

ALTER TABLE tickers DROP CONSTRAINT IF EXISTS tickers_universe_check;
ALTER TABLE tickers ADD CONSTRAINT tickers_universe_check CHECK (universe IN ('sp500', 'extra', 'market'));

ALTER TABLE tickers
    ADD COLUMN IF NOT EXISTS kind                 TEXT CHECK (kind IN ('stock', 'etf', 'adr')),
    ADD COLUMN IF NOT EXISTS exchange             TEXT,             -- MIC, e.g. 'XNAS'
    -- Index membership: 'sp500', 'ndx' (Nasdaq-100), 'dow' (Dow Jones Industrial Average).
    ADD COLUMN IF NOT EXISTS tags                 TEXT[] NOT NULL DEFAULT '{}',
    -- Median daily dollar volume over the liquidity window (USD) and the latest close.
    ADD COLUMN IF NOT EXISTS dollar_volume        DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS last_close           DOUBLE PRECISION,
    -- TRUE = 1-minute bars (curated + the most liquid); FALSE = daily bars + latest snapshot.
    ADD COLUMN IF NOT EXISTS minute               BOOLEAN NOT NULL DEFAULT TRUE,
    -- Ticker details (one call per ticker, a few hundred a day): SIC code -> sector.
    ADD COLUMN IF NOT EXISTS sic_code             TEXT,
    ADD COLUMN IF NOT EXISTS sic_description      TEXT,
    ADD COLUMN IF NOT EXISTS market_cap           DOUBLE PRECISION,
    ADD COLUMN IF NOT EXISTS list_date            DATE,
    ADD COLUMN IF NOT EXISTS details_checked_at   TIMESTAMPTZ,
    -- Set when the ticker joined without history; cleared once its 5 years are fetched.
    ADD COLUMN IF NOT EXISTS history_requested_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS tickers_active_idx ON tickers (ticker) WHERE active;

-- S&P 500 rows from before this migration: tag them.
UPDATE tickers SET tags = ARRAY['sp500'] WHERE universe = 'sp500' AND tags = '{}';

CREATE TABLE IF NOT EXISTS grouped_liquidity (
    day           DATE NOT NULL,
    symbol        TEXT NOT NULL,                 -- as Massive spells it that day
    close         DOUBLE PRECISION NOT NULL,
    dollar_volume DOUBLE PRECISION NOT NULL,     -- VWAP x shares traded
    PRIMARY KEY (day, symbol)
);

CREATE TABLE IF NOT EXISTS latest_quotes (
    ticker     TEXT PRIMARY KEY,
    price      DOUBLE PRECISION NOT NULL,
    ts         TIMESTAMPTZ NOT NULL,             -- time of that price (15-min delayed on Starter)
    prev_close DOUBLE PRECISION,
    day_volume DOUBLE PRECISION,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
