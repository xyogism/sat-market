-- 035: tax lot settings (patch 32): user_settings accepts the key 'tax' = { method: fifo | hifo | lifo | specific,
-- pins: item keys of the lots that leave first under "specific" }. Idempotent.
ALTER TABLE user_settings DROP CONSTRAINT IF EXISTS user_settings_key_check;
ALTER TABLE user_settings ADD CONSTRAINT user_settings_key_check
    CHECK (key IN ('calculator', 'debts', 'scenarios', 'bank', 'necta', 'goals', 'location', 'mappings', 'tax'));
