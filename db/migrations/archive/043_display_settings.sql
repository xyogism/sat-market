-- 043: the analysis pages' denomination toggle (patch 47). Idempotent.
--   user_settings accepts the key 'display': { denom: sats | btc | usd, prices: day | end }, the user's choice of
--   denomination and BTC price basis, which a page opened without ?denom= / ?prices= starts from.
ALTER TABLE user_settings DROP CONSTRAINT IF EXISTS user_settings_key_check;
ALTER TABLE user_settings ADD CONSTRAINT user_settings_key_check
    CHECK (key IN ('calculator', 'debts', 'scenarios', 'bank', 'necta', 'goals', 'location', 'mappings', 'tax', 'display'));
