-- =============================================================================
-- Migration 006: goal planner settings
-- =============================================================================
-- Safe to run more than once. db/init.sql already has the new constraint, so
-- fresh installs need nothing. On an EXISTING database (after 005) apply:
--
--   docker compose exec -T db psql -U satmarket < db/migrations/006_goals.sql
--
-- What it changes:
--   * user_settings accepts the key 'goals': the Goals view's form (goals,
--     starting position, strategy terms, price pins; web/src/lib/goals/form.ts),
--     saved per account like the calculator's settings. No new tables.
-- =============================================================================

ALTER TABLE user_settings DROP CONSTRAINT IF EXISTS user_settings_key_check;
ALTER TABLE user_settings ADD CONSTRAINT user_settings_key_check
    CHECK (key IN ('calculator', 'debts', 'scenarios', 'bank', 'necta', 'goals'));
