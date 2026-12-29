-- =============================================================================
-- Migration 024: an export's running BTC balance per imported row (Gemini's "BTC Balance" column), for the
-- reconciliation check in Diagnostics (export balance vs the stored rows).
-- =============================================================================
-- Safe to run more than once. To apply by hand on an existing database:
--   docker compose exec -T db psql -U satmarket < db/migrations/024_exchange_balance_after.sql
ALTER TABLE exchange_txs ADD COLUMN IF NOT EXISTS balance_after BIGINT;
