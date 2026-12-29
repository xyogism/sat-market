-- 046: card and loan agreements (patch 51). Idempotent.
--   debt_agreements   one uploaded agreement. account_id stays null until it is linked to an account key.
--                     The newest effective_date for an account is the current version (chosen in the app).
--                     lender, product, file name and the extracted text are encrypted. The text is masked
--                     before it is stored: full card numbers and SSNs never land in the column.
--                     last4 is four digits or null. terms is the Schumer / TILA read (null = unknown).
--                     The PDF bytes are not kept: file_hmac identifies a re-upload of the same file.
-- Debt alerts are computed when /debts is read. decision_alerts (migration 013) is one sell-or-hold
-- rule per user, so it is not a place to store these.
CREATE TABLE IF NOT EXISTS debt_agreements (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    account_id        TEXT,
    lender_enc        TEXT,
    product_enc       TEXT,
    last4             TEXT CHECK (last4 IS NULL OR last4 ~ '^[0-9]{4}$'),
    agreement_type    TEXT NOT NULL CHECK (agreement_type IN ('card', 'personal_loan', 'line_of_credit', 'bnpl', 'other')),
    effective_date    DATE,
    is_exact_version  BOOLEAN NOT NULL DEFAULT false,
    source_url        TEXT,
    file_hmac         TEXT,
    name_enc          TEXT,
    text_enc          TEXT,
    terms             JSONB NOT NULL DEFAULT '{}',
    uploaded_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS debt_agreements_user_idx ON debt_agreements (user_id, effective_date DESC);
CREATE UNIQUE INDEX IF NOT EXISTS debt_agreements_file_idx ON debt_agreements (user_id, file_hmac) WHERE file_hmac IS NOT NULL;
