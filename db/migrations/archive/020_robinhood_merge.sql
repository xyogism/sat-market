-- =============================================================================
-- Migration 020: Robinhood activity CSVs and duplicate merging across sources
-- =============================================================================
-- Safe to run more than once. To apply by hand on an existing database:
--   docker compose exec -T db psql -U satmarket < db/migrations/020_robinhood_merge.sql
--
-- bank_uploads.bank_account_id   the linked account an uploaded file IS (a Robinhood activity CSV assigned
--                                to the linked Robinhood account, a workbook whose last 4 match a Plaid
--                                account): its rows then merge only with that account's Plaid rows.
-- transactions.process_date / settle_date / trans_code   Robinhood CSV columns (Activity Date is `date`).
-- transaction_unmerges           pairs of rows the user split apart ("unmerge"): the merge (lib/bank/merge.ts,
--                                computed when rows are read) never puts them in one group again.

ALTER TABLE bank_uploads ADD COLUMN IF NOT EXISTS bank_account_id UUID REFERENCES bank_accounts (id) ON DELETE SET NULL;

ALTER TABLE transactions ADD COLUMN IF NOT EXISTS process_date DATE;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS settle_date DATE;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS trans_code TEXT;

CREATE TABLE IF NOT EXISTS transaction_unmerges (
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    a_id       UUID NOT NULL REFERENCES transactions (id) ON DELETE CASCADE,
    b_id       UUID NOT NULL REFERENCES transactions (id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, a_id, b_id),
    CHECK (a_id < b_id)
);
