-- Patch 14: the credit limit Plaid reports for a card / line of credit (balances.limit), for utilization and
-- over-limit flags on /link and debts. Nullable: depository and loan accounts have none. Idempotent.
ALTER TABLE bank_accounts ADD COLUMN IF NOT EXISTS credit_limit NUMERIC(16, 2);
