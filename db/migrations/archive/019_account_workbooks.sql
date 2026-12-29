-- =============================================================================
-- Migration 019: account workbooks (one .xlsx per account: Transactions, Summary, Statements, Issues)
-- =============================================================================
-- Safe to run more than once. Each imported workbook is a bank_uploads row (its transactions are normal
-- 'upload' rows) plus this row: the account's type, issuer and LAST 4 digits only, the Summary's figures
-- (numbers and dates, no account numbers), and the Statements and Issues sheets (encrypted: file names
-- and details can carry account numbers) for the reconciliation view and the Needs attention queue.
-- To apply by hand on an existing database:
--   docker compose exec -T db psql -U satmarket < db/migrations/019_account_workbooks.sql

CREATE TABLE IF NOT EXISTS account_workbooks (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id        UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    upload_id      UUID NOT NULL UNIQUE REFERENCES bank_uploads (id) ON DELETE CASCADE,
    account_key    TEXT NOT NULL,                       -- hash of kind, issuer and last 4
    kind           TEXT NOT NULL CHECK (kind IN ('credit_card', 'line_of_credit', 'installment_loan', 'checking', 'savings', 'other')),
    account_type   TEXT NOT NULL,                       -- as the Summary says ("Credit Card (revolving)")
    issuer         TEXT NOT NULL DEFAULT '',
    last4          TEXT CHECK (last4 IS NULL OR last4 ~ '^[0-9]{4}$'),
    summary        JSONB NOT NULL,                      -- balances, rate, payments, due dates (lib/bank/workbook.ts WorkbookSummary)
    statements_enc TEXT,
    issues_enc     TEXT,
    warnings       INTEGER NOT NULL DEFAULT 0,          -- Issues rows with severity warning / error
    infos          INTEGER NOT NULL DEFAULT 0,
    issues_seen    BOOLEAN NOT NULL DEFAULT false,      -- the user marked the warnings as checked
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, account_key)
);
CREATE INDEX IF NOT EXISTS account_workbooks_user_idx ON account_workbooks (user_id);
