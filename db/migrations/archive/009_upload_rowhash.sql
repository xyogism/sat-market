-- =============================================================================
-- Migration 009: stable row hashes for uploaded bank spreadsheets
-- =============================================================================
-- Safe to run more than once. The same statements are in db/init.sql (fresh
-- installs get them automatically). To apply by hand on an existing database
-- (a second; the web app needs it before uploads are saved again):
--
--   docker compose exec -T db psql -U satmarket < db/migrations/009_upload_rowhash.sql
--
-- What it adds:
--   * `transactions.row_hash`: for rows read from an uploaded spreadsheet, an
--     HMAC (keyed with the server's DATA_ENCRYPTION_KEY, bound to the user) of
--     "date | cents | merchant | n-th identical row in the file". It does not
--     depend on the file's name, row order or other columns, so re-uploading
--     the same file, or an export whose dates overlap an earlier one, gives
--     the same hashes. The timeline counts a row once (lib/bank/dedupe.ts);
--     the duplicate rows stay stored, so removing the first file brings them
--     back. Plaid rows keep NULL. Existing upload rows are filled in by the
--     app the next time the timeline is read (from the stored sheet).
-- =============================================================================

ALTER TABLE transactions ADD COLUMN IF NOT EXISTS row_hash TEXT;
CREATE INDEX IF NOT EXISTS transactions_row_hash_idx ON transactions (user_id, row_hash) WHERE row_hash IS NOT NULL;
