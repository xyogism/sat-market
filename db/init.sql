-- =============================================================================
-- Sat Market database schema
-- =============================================================================
-- This file runs ONCE, automatically, the first time the Postgres container
-- starts with an empty data volume (it is mounted into
-- /docker-entrypoint-initdb.d/). If you change it later, either apply the
-- change by hand with psql, or wipe the volume (`docker compose down -v`,
-- which DELETES ALL DATA) and start again.
--
-- Only public price data lives here: BTC candles, everyday consumer prices and
-- yearly BLS income figures. Nothing about visitors is stored (the calculator
-- and the NECTA Map demo run in the browser).
--
-- The tables of the old personal-finance and stock features are NOT created
-- any more (their history is in db/migrations/archive/). This file never drops
-- anything: an existing database keeps those tables until someone archives
-- and drops them by hand.
--
-- Design in one paragraph:
--   * `assets`  - one row per thing we track (today: BTC).
--   * `bars_1m` - 1-minute OHLCV candles, in USD.
--   * `bars_1d` - daily OHLCV candles, in USD.
--
-- Why two tables instead of one table with a `timeframe` column?
--   Queries stay simpler (no `AND timeframe = '1m'` everywhere), and each table
--   can get its own chunk size and compression schedule.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS timescaledb;

-- -----------------------------------------------------------------------------
-- assets
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS assets (
    ticker     TEXT PRIMARY KEY,                 -- 'BTC'
    name       TEXT NOT NULL,                    -- human readable name
    type       TEXT NOT NULL DEFAULT 'crypto'    -- what kind of asset it is
               CHECK (type IN ('stock', 'etf', 'crypto', 'index', 'commodity')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO assets (ticker, name, type) VALUES ('BTC', 'Bitcoin', 'crypto')
ON CONFLICT (ticker) DO NOTHING;

-- -----------------------------------------------------------------------------
-- bars_1m and bars_1d (TimescaleDB hypertables)
-- -----------------------------------------------------------------------------
-- `ts` is the START of the candle, in UTC.
--   * bars_1m: the minute the candle opened, e.g. 14:31:00Z.
--   * bars_1d: midnight UTC of the calendar day the candle belongs to.
--
-- Prices are DOUBLE PRECISION: plenty of precision for display/charting and
-- the `pg` driver returns them as plain JS numbers (NUMERIC would come back
-- as strings).
--
-- The PRIMARY KEY (ticker, ts) is what makes inserts idempotent: the worker
-- uses INSERT ... ON CONFLICT (ticker, ts) DO UPDATE, so re-running a
-- backfill never creates duplicates.
CREATE TABLE IF NOT EXISTS bars_1m (
    ticker TEXT             NOT NULL REFERENCES assets (ticker),
    ts     TIMESTAMPTZ      NOT NULL,
    open   DOUBLE PRECISION NOT NULL,
    high   DOUBLE PRECISION NOT NULL,
    low    DOUBLE PRECISION NOT NULL,
    close  DOUBLE PRECISION NOT NULL,
    volume DOUBLE PRECISION NOT NULL DEFAULT 0,
    PRIMARY KEY (ticker, ts)
);

-- bars_1d has exactly the same columns and primary key as bars_1m.
CREATE TABLE IF NOT EXISTS bars_1d (LIKE bars_1m INCLUDING ALL);
ALTER TABLE bars_1d
    ADD CONSTRAINT bars_1d_ticker_fkey FOREIGN KEY (ticker) REFERENCES assets (ticker);

-- Turn them into hypertables: Timescale transparently splits each table into
-- time "chunks". Old chunks can then be compressed (below).
SELECT create_hypertable('bars_1m', 'ts', chunk_time_interval => INTERVAL '7 days',  if_not_exists => TRUE);
SELECT create_hypertable('bars_1d', 'ts', chunk_time_interval => INTERVAL '365 days', if_not_exists => TRUE);

-- -----------------------------------------------------------------------------
-- Compression
-- -----------------------------------------------------------------------------
-- Compressed chunks typically use ~10x less disk. Grouping ("segmenting") by
-- ticker keeps per-ticker range queries fast. Inserts/upserts into compressed
-- chunks still work on modern TimescaleDB (2.11+), just a bit slower.
--
-- Compression is a feature of the "Timescale License" build, which the
-- official timescale/timescaledb Docker image includes. Some distro packages
-- (e.g. Debian's postgresql-*-timescaledb) are Apache-only and lack it, so we
-- wrap this in a DO block: if it fails we log a notice instead of aborting.
DO $$
BEGIN
    ALTER TABLE bars_1m SET (timescaledb.compress,
                             timescaledb.compress_segmentby = 'ticker',
                             timescaledb.compress_orderby   = 'ts DESC');
    PERFORM add_compression_policy('bars_1m', INTERVAL '14 days', if_not_exists => TRUE);

    ALTER TABLE bars_1d SET (timescaledb.compress,
                             timescaledb.compress_segmentby = 'ticker',
                             timescaledb.compress_orderby   = 'ts DESC');
    PERFORM add_compression_policy('bars_1d', INTERVAL '2 years', if_not_exists => TRUE);
EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'Compression not enabled (%). Everything else still works.', SQLERRM;
END
$$;


-- =============================================================================
-- Everyday consumer prices in sats
-- =============================================================================
-- (Originally db/migrations/001_consumer.sql, now in db/migrations/archive/,
-- which also explains the design. The worker adds the 007 columns on start.)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- consumer_items
-- -----------------------------------------------------------------------------
-- `kind` says how to read the numbers in consumer_prices:
--   'price'   - an actual dollar price (BLS average price, USDA cattle price).
--   'index'   - a price INDEX with no dollar meaning on its own (CPI). We turn it
--               into dollars by anchoring it to `base_usd` in `base_month`:
--                   value_usd = base_usd * index / index_in_base_month
--               e.g. "$100 of January 2021 goods, CPI-adjusted".
--   'curated' - a list price we researched by hand (see curated_prices).
CREATE TABLE IF NOT EXISTS consumer_items (
    slug            TEXT PRIMARY KEY,               -- URL id, e.g. 'eggs' -> /goods/eggs
    name            TEXT NOT NULL,                  -- e.g. 'Eggs'
    category        TEXT NOT NULL,                  -- e.g. 'groceries', 'energy', 'subscriptions'
    unit            TEXT NOT NULL,                  -- e.g. 'dozen', 'gallon', 'month'
    kind            TEXT NOT NULL CHECK (kind IN ('price', 'index', 'curated')),
    source          TEXT NOT NULL,                  -- e.g. 'U.S. Bureau of Labor Statistics'
    series_id       TEXT,                           -- e.g. 'APU0000708111' (NULL for curated)
    source_url      TEXT,                           -- where a human can check the numbers
    description     TEXT NOT NULL,                  -- one line: what the number means
    sort_order      INT  NOT NULL DEFAULT 0,        -- display order on the home page
    -- Only for kind = 'index':
    base_month      DATE,                           -- e.g. 2021-01-01
    base_usd        DOUBLE PRECISION,               -- dollars the index is anchored to
    base_source_url TEXT,                           -- citation for base_usd, if it's a real-world price
    -- When the worker last refreshed this item (it re-fetches about once a day).
    last_synced_at  TIMESTAMPTZ,
    -- Migration 007: why the history starts late / has holes / is spliced, and
    -- how often the source publishes (non-monthly values are held per month).
    history_note    TEXT,
    frequency       TEXT NOT NULL DEFAULT 'monthly',
    CHECK (kind <> 'index' OR (base_month IS NOT NULL AND base_usd IS NOT NULL))
);

-- -----------------------------------------------------------------------------
-- consumer_prices: one row per item per month
-- -----------------------------------------------------------------------------
-- `month` is the first day of the month (e.g. 2026-08-01 = August 2026).
-- `value` is what the source published: dollars for 'price' and 'curated'
-- items, an index level (e.g. 334.98) for 'index' items. The view below turns
-- it into dollars and sats. Months the source skipped (BLS published no data
-- for October 2025 because of the government shutdown) are simply missing.
CREATE TABLE IF NOT EXISTS consumer_prices (
    slug  TEXT             NOT NULL REFERENCES consumer_items (slug) ON DELETE CASCADE,
    month DATE             NOT NULL CHECK (extract(day FROM month) = 1),
    value DOUBLE PRECISION NOT NULL,
    PRIMARY KEY (slug, month)
);

-- -----------------------------------------------------------------------------
-- consumer_prices_area: regional / metro average prices (migration 007)
-- -----------------------------------------------------------------------------
-- The same BLS average prices as consumer_prices, for the 4 Census regions
-- (0100 Northeast, 0200 Midwest, 0300 South, 0400 West) and the metro areas
-- BLS publishes (gasoline, electricity). Used by the everyday prices page's
-- location setting (web/src/lib/location.ts); items without regional series
-- are adjusted there with BEA Regional Price Parities instead.
CREATE TABLE IF NOT EXISTS consumer_prices_area (
    slug  TEXT             NOT NULL REFERENCES consumer_items (slug) ON DELETE CASCADE,
    area  TEXT             NOT NULL,                -- BLS area code: '0100'..'0400' regions, 'S49B' San Francisco...
    month DATE             NOT NULL CHECK (extract(day FROM month) = 1),
    value DOUBLE PRECISION NOT NULL,                -- dollars per unit (average prices only)
    PRIMARY KEY (slug, area, month)
);

-- -----------------------------------------------------------------------------
-- curated_prices: researched list-price changes (subscriptions)
-- -----------------------------------------------------------------------------
-- One row per price change: "from `effective_date`, new subscribers paid
-- `price_usd` per month". The first row of each item is the price already in
-- effect at the start of our data window. Kept in the database so the web app
-- can show every change with its source on the item's page.
CREATE TABLE IF NOT EXISTS curated_prices (
    slug           TEXT             NOT NULL REFERENCES consumer_items (slug) ON DELETE CASCADE,
    effective_date DATE             NOT NULL,
    price_usd      DOUBLE PRECISION NOT NULL,
    source_name    TEXT             NOT NULL,     -- e.g. 'CNBC'
    source_url     TEXT             NOT NULL,
    note           TEXT,
    PRIMARY KEY (slug, effective_date)
);

-- -----------------------------------------------------------------------------
-- btc_monthly: average BTC/USD per calendar month (UTC)
-- -----------------------------------------------------------------------------
-- Consumer prices are monthly averages too (BLS collects prices throughout the
-- month), so we convert them with the AVERAGE of BTC's daily closes in that
-- month rather than one arbitrary day's close. For the current, unfinished
-- month this is the average so far.
CREATE OR REPLACE VIEW btc_monthly AS
SELECT
    date_trunc('month', ts AT TIME ZONE 'UTC')::date AS month,
    avg(close)                                       AS btc_usd,
    count(*)                                         AS days     -- how many daily closes were averaged
FROM bars_1d
WHERE ticker = 'BTC'
GROUP BY 1;

-- -----------------------------------------------------------------------------
-- consumer_prices_sats: every monthly value in USD and in sats
-- -----------------------------------------------------------------------------
-- For 'index' items the LATERAL subquery looks up the index level in the base
-- month; if that month is missing the item's rows are left out (we can't
-- convert the index to dollars without it). Months with no BTC price are left
-- out too.
CREATE OR REPLACE VIEW consumer_prices_sats AS
SELECT
    p.slug,
    p.month,
    p.value,
    usd.value_usd,
    m.btc_usd,
    usd.value_usd / m.btc_usd * 100000000 AS value_sats
FROM consumer_prices p
JOIN consumer_items i ON i.slug = p.slug
CROSS JOIN LATERAL (
    SELECT CASE
        WHEN i.kind = 'index' THEN i.base_usd * p.value / (
            SELECT b.value FROM consumer_prices b WHERE b.slug = p.slug AND b.month = i.base_month)
        ELSE p.value
    END AS value_usd
) usd
JOIN btc_monthly m ON m.month = p.month
WHERE usd.value_usd IS NOT NULL;

-- Example queries (try them in psql):
--   SELECT * FROM consumer_prices_sats WHERE slug = 'eggs' ORDER BY month DESC LIMIT 12;
--   SELECT * FROM btc_monthly ORDER BY month DESC LIMIT 12;


-- -----------------------------------------------------------------------------
-- worker_state: small key/value notes (e.g. when the goods were last synced)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS worker_state (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);



-- -----------------------------------------------------------------------------
-- bls_annual: one value per BLS series per year (income presets)
-- -----------------------------------------------------------------------------
-- Yearly BLS figures behind the Bitcoin Standard calculator's "Start from a
-- typical American" presets (web/src/lib/standard/income/):
--   CXU<item>LB<group>M  Consumer Expenditure Surveys, mean USD per year per
--                        consumer unit (items INCAFTTX, INCBEFTX, TOTALEXP,
--                        INSPENSN; groups: all, income quintiles, occupation)
--   LEU...               Current Population Survey, median usual WEEKLY
--                        earnings of full-time workers (annual average)
-- The worker (worker/src/income.ts) fills it from the BLS API at most once
-- every 30 days; the web merges these rows over its committed snapshot, so
-- the table may stay empty without breaking anything. `value` is exactly
-- what BLS published (no conversion).
CREATE TABLE IF NOT EXISTS bls_annual (
    series_id  TEXT NOT NULL,                     -- e.g. 'CXUINCAFTTXLB0104M'
    year       INT  NOT NULL,                     -- calendar year, e.g. 2024
    value      DOUBLE PRECISION NOT NULL,
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (series_id, year)
);
