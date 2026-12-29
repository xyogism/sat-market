-- 048: utility bill history and bill-payment matches (patch 60). Idempotent.
--   utility_bills          one row per parsed utility bill PDF (provider 'coa' = City of Austin Utilities), on one
--                          saved bill debt (debt_id: the id in user_settings 'debts'). Figures only: no names, no
--                          address; account and invoice numbers as last 4 only. invoice_hmac is a keyed hash of the
--                          full invoice number (duplicate check), file_hmac one of the PDF bytes (the PDF isn't kept).
--                          A bill date or an invoice already on file for the same provider + account is a duplicate.
--   utility_bill_payments  the transaction paired with a bill's reported payment: 'applied' (one candidate, written
--                          through the change log as Sat Market, undoable), 'proposed' (several candidates: waiting
--                          in the review deck) or 'dismissed' (the user took it back; never proposed again).
--                          One to one: a transaction is applied to at most one bill, a bill has at most one applied.
CREATE TABLE IF NOT EXISTS utility_bills (
    id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id                UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    debt_id                TEXT NOT NULL,
    provider               TEXT NOT NULL CHECK (provider ~ '^[a-z0-9-]{2,24}$'),
    account_last4          TEXT CHECK (account_last4 IS NULL OR account_last4 ~ '^[0-9]{4}$'),
    invoice_last4          TEXT CHECK (invoice_last4 IS NULL OR invoice_last4 ~ '^[0-9]{4}$'),
    invoice_hmac           TEXT,
    bill_date              DATE NOT NULL,
    due_date               DATE,
    period_start           DATE,
    period_end             DATE,
    service_days           INTEGER CHECK (service_days IS NULL OR service_days BETWEEN 0 AND 400),
    last_bill_total_usd    NUMERIC,
    payments_usd           NUMERIC NOT NULL DEFAULT 0,
    previous_balance_usd   NUMERIC NOT NULL DEFAULT 0,
    new_charges_usd        NUMERIC NOT NULL,
    service_charges_usd    NUMERIC NOT NULL DEFAULT 0,
    late_fees_usd          NUMERIC NOT NULL DEFAULT 0,
    other_fees_usd         NUMERIC NOT NULL DEFAULT 0,
    total_due_usd          NUMERIC NOT NULL,
    penalty_after_due_usd  NUMERIC,
    kwh                    INTEGER CHECK (kwh IS NULL OR kwh >= 0),
    charges                JSONB NOT NULL DEFAULT '[]'::jsonb,
    warnings               JSONB NOT NULL DEFAULT '[]'::jsonb,
    file_hmac              TEXT,
    created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS utility_bills_date_idx ON utility_bills (user_id, provider, (coalesce(account_last4, '')), bill_date);
CREATE UNIQUE INDEX IF NOT EXISTS utility_bills_invoice_idx ON utility_bills (user_id, provider, (coalesce(account_last4, '')), invoice_hmac) WHERE invoice_hmac IS NOT NULL;
CREATE INDEX IF NOT EXISTS utility_bills_debt_idx ON utility_bills (user_id, debt_id, bill_date);

CREATE TABLE IF NOT EXISTS utility_bill_payments (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    bill_id      UUID NOT NULL REFERENCES utility_bills (id) ON DELETE CASCADE,
    tx_key       TEXT NOT NULL,
    payment_usd  NUMERIC NOT NULL,
    tx_usd       NUMERIC NOT NULL,
    fee_usd      NUMERIC NOT NULL DEFAULT 0,
    via          TEXT NOT NULL CHECK (via IN ('exact', 'strike-fee')),
    status       TEXT NOT NULL CHECK (status IN ('applied', 'proposed', 'dismissed')),
    change_ids   UUID[] NOT NULL DEFAULT '{}',
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, bill_id, tx_key)
);
CREATE UNIQUE INDEX IF NOT EXISTS utility_bill_payments_tx_idx ON utility_bill_payments (user_id, tx_key) WHERE status = 'applied';
CREATE UNIQUE INDEX IF NOT EXISTS utility_bill_payments_bill_idx ON utility_bill_payments (user_id, bill_id) WHERE status = 'applied';
