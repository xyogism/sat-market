-- =============================================================================
-- Migration 001: everyday consumer prices, priced in sats
-- =============================================================================
-- Adds three tables and two views. Safe to run more than once (everything is
-- IF NOT EXISTS / CREATE OR REPLACE). The same statements are at the bottom of
-- db/init.sql, so fresh installs get them automatically. On an EXISTING
-- database apply this file by hand:
--
--   docker compose exec -T db psql -U satmarket < db/migrations/001_consumer.sql
--
-- Design in one paragraph:
--   * `consumer_items`   - one row per thing we price: eggs, gasoline, Netflix...
--                          The worker fills it from worker/src/data/items.ts.
--   * `consumer_prices`  - one value per item per MONTH, exactly as the source
--                          published it (USD for prices, an index level for
--                          CPI indexes).
--   * `curated_prices`   - hand-researched list-price changes (subscriptions),
--                          each with a source URL. The worker expands them into
--                          monthly rows in `consumer_prices`.
--   * `btc_monthly`      - the average of BTC's daily closes in each month.
--   * `consumer_prices_sats` - joins the two: value_usd / btc_usd * 100,000,000.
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
-- out too, like the stock *_sats views.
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
