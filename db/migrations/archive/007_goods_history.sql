-- =============================================================================
-- Migration 007: everyday prices back to 2015, more items; gap-filler memory
-- =============================================================================
-- Safe to run more than once (IF NOT EXISTS everywhere). db/init.sql already
-- has these changes, so fresh installs need nothing. The worker also applies
-- exactly these statements itself when it starts (ensureGoodsSchema in
-- worker/src/db.ts), so on an EXISTING database this file is optional:
--
--   docker compose exec -T db psql -U satmarket < db/migrations/007_goods_history.sql
--
-- What it changes:
--   * consumer_items.history_note - why an item's history starts after July
--     2015, has holes, or is spliced from two series (shown on its page).
--   * consumer_items.frequency    - how often the source publishes: monthly,
--     quarterly (median home price), semiannual (Big Mac), annual (income).
--     Non-monthly figures are held flat for each month of their period.
--   * daily_no_data               - days the per-ticker stock API confirmed
--     have no daily bar for a ticker (trading suspensions, halts), so the
--     daily gap filler stops asking for them on every start.
--   * consumer_prices_area        - BLS average prices for the 4 Census regions
--     and the metro areas BLS publishes (eggs, milk, gasoline, electricity...),
--     for the location setting of the everyday prices page.
--   * user_settings accepts the key 'location' (the chosen state or metro).
--
-- No data changes: the worker fetches the longer history (July 2015 on) by
-- itself on its next start, because the coverage it remembers in
-- worker_state ('goods_coverage:<provider>') doesn't match yet.
-- =============================================================================

ALTER TABLE consumer_items ADD COLUMN IF NOT EXISTS history_note TEXT;
ALTER TABLE consumer_items ADD COLUMN IF NOT EXISTS frequency TEXT NOT NULL DEFAULT 'monthly';

CREATE TABLE IF NOT EXISTS daily_no_data (
    ticker     TEXT        NOT NULL,
    day        DATE        NOT NULL,                -- a trading day (grouped endpoint had >1000 results)
    checked_at TIMESTAMPTZ NOT NULL DEFAULT now(),  -- when the per-ticker endpoint returned nothing for it
    PRIMARY KEY (ticker, day)
);

CREATE TABLE IF NOT EXISTS consumer_prices_area (
    slug  TEXT             NOT NULL REFERENCES consumer_items (slug) ON DELETE CASCADE,
    area  TEXT             NOT NULL,                -- BLS area code: '0100'..'0400' regions, 'S49B' San Francisco...
    month DATE             NOT NULL CHECK (extract(day FROM month) = 1),
    value DOUBLE PRECISION NOT NULL,                -- dollars per unit (average prices only)
    PRIMARY KEY (slug, area, month)
);

ALTER TABLE user_settings DROP CONSTRAINT IF EXISTS user_settings_key_check;
ALTER TABLE user_settings ADD CONSTRAINT user_settings_key_check
    CHECK (key IN ('calculator', 'debts', 'scenarios', 'bank', 'necta', 'goals', 'location'));
