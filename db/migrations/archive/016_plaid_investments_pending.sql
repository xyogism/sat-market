-- =============================================================================
-- Migration 016: plaid_items.investments may be 'pending'
-- =============================================================================
-- Safe to run more than once. Investments added after Link (additional_consented_products / update mode) are
-- fetched with async_update: Plaid answers PRODUCT_NOT_READY until the INVESTMENTS_TRANSACTIONS: HISTORICAL_UPDATE
-- webhook, so the Item's investments state is 'pending' meanwhile. db/init.sql already has the new constraint.
-- To apply by hand on an existing database:
--   docker compose exec -T db psql -U satmarket < db/migrations/016_plaid_investments_pending.sql

ALTER TABLE plaid_items DROP CONSTRAINT IF EXISTS plaid_items_investments_check;
ALTER TABLE plaid_items ADD CONSTRAINT plaid_items_investments_check
    CHECK (investments IS NULL OR investments IN ('ok', 'pending', 'consent', 'unsupported', 'error'));
