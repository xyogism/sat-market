-- 044: tax return import (patch 48). Idempotent.
--   tax_documents     one detected form from an upload. The PDF is not kept: file_hmac identifies the bytes.
--                     The payer / employer name is encrypted. ein_last4 is the last 4 digits only.
--                     status: saved (as read), edited (the user corrected the detection), unreadable (no text layer).
--   tax_figures       a line on that form (wages, box 1, interest, …) and its amount.
--   tax_year_summary  one row per tax year, taken from the 1040 (and Schedule C): wages, interest, dividends,
--                     capital gains, Schedule C net, total tax, filing status.
--   income_sources    a payer linked to the deposits that paid them, the counterparty name, and the deposit rule
--                     proposed when the user accepts the match (the rule still waits in the review deck).
-- Likely-1099 cards are review decisions of card_kind 'income' (approve / reject / set payer).
CREATE TABLE IF NOT EXISTS tax_documents (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id        UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    file_hmac      TEXT NOT NULL,
    name_enc       TEXT,
    form_type      TEXT NOT NULL,
    tax_year       INTEGER,
    payer_enc      TEXT,
    ein_last4      TEXT,
    filing_status  TEXT,
    status         TEXT NOT NULL DEFAULT 'saved' CHECK (status IN ('saved', 'edited', 'unreadable')),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS tax_documents_user_idx ON tax_documents (user_id, tax_year);

CREATE TABLE IF NOT EXISTS tax_figures (
    id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id   UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    doc_id    UUID NOT NULL REFERENCES tax_documents (id) ON DELETE CASCADE,
    line_key  TEXT NOT NULL,
    amount    NUMERIC NOT NULL,
    UNIQUE (doc_id, line_key)
);
CREATE INDEX IF NOT EXISTS tax_figures_doc_idx ON tax_figures (doc_id);

CREATE TABLE IF NOT EXISTS tax_year_summary (
    user_id         UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    tax_year        INTEGER NOT NULL,
    wages           NUMERIC,
    interest        NUMERIC,
    dividends       NUMERIC,
    capital_gains   NUMERIC,
    schedule_c_net  NUMERIC,
    total_tax       NUMERIC,
    filing_status   TEXT,
    refund          NUMERIC,
    amount_owed     NUMERIC,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, tax_year)
);

CREATE TABLE IF NOT EXISTS income_sources (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id          UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    doc_id           UUID REFERENCES tax_documents (id) ON DELETE SET NULL,
    payer_enc        TEXT NOT NULL,
    payer_hmac       TEXT NOT NULL,
    ein_last4        TEXT,
    form_type        TEXT NOT NULL,
    tax_year         INTEGER,
    category         TEXT,
    line_key         TEXT,
    counterparty_enc TEXT,
    rule_id          UUID,
    status           TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'accepted', 'rejected')),
    tx_keys          TEXT[] NOT NULL DEFAULT '{}',
    target_usd       NUMERIC,
    matched_usd      NUMERIC,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS income_sources_user_idx ON income_sources (user_id, tax_year, status);

ALTER TABLE review_decisions DROP CONSTRAINT IF EXISTS review_decisions_card_kind_check;
ALTER TABLE review_decisions ADD CONSTRAINT review_decisions_card_kind_check
    CHECK (card_kind IN ('proposal', 'uncertain', 'rule', 'question', 'income'));
