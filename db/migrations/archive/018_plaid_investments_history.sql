-- =============================================================================
-- Migration 018: Plaid investments history bookkeeping
-- =============================================================================
-- Safe to run more than once. What the last full /investments/transactions/get read for each Item, so Diagnostics can
-- compare it with what is stored, and whether Plaid has said the investments history is complete:
--   investments_total          total_investment_transactions Plaid reported for the 730-day window
--   investments_earliest       earliest date Plaid returned in that window
--   investments_window_start   the start_date asked for
--   investments_history_ready  true once INVESTMENTS_TRANSACTIONS: HISTORICAL_UPDATE arrived, or the Item was
--                              created with Investments (no async extraction). While false, the daily job re-reads
--                              the full window every hour it runs, because an async_update read can return just the recent
--                              rows Plaid has extracted so far and still answer 200.
ALTER TABLE plaid_items ADD COLUMN IF NOT EXISTS investments_total INTEGER;
ALTER TABLE plaid_items ADD COLUMN IF NOT EXISTS investments_earliest DATE;
ALTER TABLE plaid_items ADD COLUMN IF NOT EXISTS investments_window_start DATE;
ALTER TABLE plaid_items ADD COLUMN IF NOT EXISTS investments_history_ready BOOLEAN NOT NULL DEFAULT false;
