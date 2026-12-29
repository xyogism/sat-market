-- =============================================================================
-- Migration 003: yearly BLS income data for the Bitcoin Standard calculator
-- =============================================================================
-- Adds one table. Safe to run more than once (IF NOT EXISTS). The same
-- statement is at the bottom of db/init.sql, so fresh installs get it
-- automatically. On an EXISTING database apply this file by hand:
--
--   docker compose exec -T db psql -U satmarket < db/migrations/003_income.sql
--
-- Optional: the calculator ships with a source-cited snapshot of the same
-- series, so it works without this table (it then just doesn't pick up years
-- BLS publishes after the snapshot).
-- =============================================================================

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
