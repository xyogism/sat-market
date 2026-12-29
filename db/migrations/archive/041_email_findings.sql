-- 041: e-mail findings (patch 43). Idempotent.
--   email_findings  rows from an assistant's missing-transactions.csv / clues.csv, imported by hand in the drop zone:
--                   'placeholder' (a movement the statements don't show yet, on the account the user picked for its
--                   hint; source authority 'email', the lowest), 'enrich' (fills an existing row's counterparty /
--                   rail), 'clue' (a note shown on the related rows' review cards). The contents (counterparty,
--                   evidence, note, hint) are encrypted; date, cents and the account stay plain for matching.
--                   kept: the user undid an automatic supersede. row_hmac: re-importing the same file adds nothing.
CREATE TABLE IF NOT EXISTS email_findings (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    import_id   UUID NOT NULL,
    kind        TEXT NOT NULL CHECK (kind IN ('placeholder', 'enrich', 'clue')),
    account_ref TEXT,
    date        DATE,
    usd_cents   BIGINT,
    target_key  TEXT,
    body_enc    TEXT NOT NULL,
    row_hmac    TEXT NOT NULL,
    kept        BOOLEAN NOT NULL DEFAULT false,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS email_findings_row_idx ON email_findings (user_id, row_hmac);
CREATE INDEX IF NOT EXISTS email_findings_user_idx ON email_findings (user_id, kind);
