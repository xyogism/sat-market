-- Patch 17: remembered column mappings for spreadsheets the site doesn't know (Fold, Unbank, anything else),
-- one per format signature (a hash of the header names), in user_settings 'mappings'. Idempotent.
ALTER TABLE user_settings DROP CONSTRAINT IF EXISTS user_settings_key_check;
ALTER TABLE user_settings ADD CONSTRAINT user_settings_key_check
    CHECK (key IN ('calculator', 'debts', 'scenarios', 'bank', 'necta', 'goals', 'location', 'mappings'));
