-- =============================================================================
-- Migration 015: Plaid Investments (brokerage holdings and investment transactions)
-- =============================================================================
-- Safe to run more than once. The same statements are at the bottom of db/init.sql
-- (fresh installs). To apply by hand on an existing database:
--
--   docker compose exec -T db psql -U satmarket < db/migrations/015_plaid_investments.sql
--
-- plaid_items.investments      what the Investments product said for this Item:
--     NULL           never asked (linked before 015, or not synced since)
--     ok             holdings / investment transactions were read
--     consent        the Item was linked without Investments: re-link in update mode to grant it
--     unsupported    the institution has no investment accounts / doesn't offer Investments
--     error          the last investments read failed (investments_error has the Plaid code)
-- plaid_holdings               one row per (account, security): quantity, price and value as Plaid reported
--                              them on the last sync (replaced on every sync). No account numbers.
-- transactions.ticker / quantity / price   investment transactions (/investments/transactions/get) are stored
--                              in `transactions` like every Plaid row (external_id "inv:<id>", category
--                              INVESTMENT_<TYPE>, category_detailed the subtype) with the security's ticker,
--                              the number of shares (signed: + bought, − sold) and the price per share.
-- Debts typed on /link (and imported from /liabilities/get) live in user_settings 'debts'
-- (encrypted, the Debt planner's own key): no table here.

ALTER TABLE plaid_items ADD COLUMN IF NOT EXISTS investments TEXT
    CHECK (investments IS NULL OR investments IN ('ok', 'consent', 'unsupported', 'error'));
ALTER TABLE plaid_items ADD COLUMN IF NOT EXISTS investments_error TEXT;
ALTER TABLE plaid_items ADD COLUMN IF NOT EXISTS investments_synced_at TIMESTAMPTZ;

ALTER TABLE transactions ADD COLUMN IF NOT EXISTS ticker TEXT;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS quantity NUMERIC(24, 8);
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS price NUMERIC(20, 8);

CREATE TABLE IF NOT EXISTS plaid_holdings (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    plaid_item_id   UUID NOT NULL REFERENCES plaid_items (id) ON DELETE CASCADE,
    bank_account_id UUID REFERENCES bank_accounts (id) ON DELETE CASCADE,
    security_id     TEXT NOT NULL,
    ticker          TEXT,
    name            TEXT,
    security_type   TEXT,                 -- equity, etf, mutual fund, cryptocurrency, cash, derivative...
    quantity        NUMERIC(24, 8) NOT NULL,
    price           NUMERIC(20, 8),
    value_usd       NUMERIC(16, 2),
    cost_basis      NUMERIC(16, 2),
    iso_currency    TEXT,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (plaid_item_id, bank_account_id, security_id)
);
CREATE INDEX IF NOT EXISTS plaid_holdings_user_idx ON plaid_holdings (user_id);
