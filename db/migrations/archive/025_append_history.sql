-- 025: append history to an account (statements, OFX / QFX, PDF).
-- transactions.ref_hmac          blind index of a file row's own reference (OFX FITID): an exact match across files.
-- bank_uploads.statement_enc     the statement's period and opening / closing balances (encrypted JSON).
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS ref_hmac TEXT;
ALTER TABLE bank_uploads ADD COLUMN IF NOT EXISTS statement_enc TEXT;
