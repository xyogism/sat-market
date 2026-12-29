-- =============================================================================
-- Migration 013: "Sell or hold?" alert rule (one per user, encrypted)
-- =============================================================================
-- Safe to run more than once. The same statements are at the bottom of db/init.sql
-- (fresh installs). On an existing database apply by hand:
--
--   docker compose exec -T db psql -U satmarket < db/migrations/013_decision_alerts.sql
--
-- decision_alerts: the user's alert definition ("sell the next 3 months of
-- expenses when BTC is above $X or above its 200-day average"). rule_enc is
-- AES-256-GCM "v1.<b64url>" bound to the user and the purpose decide.alert
-- (web/src/lib/server/crypto.ts), like every other user value. Notifications
-- are a stub for now: nothing is sent, the app only previews when it would
-- have fired. ON DELETE CASCADE: deleting the account deletes the rule.
-- =============================================================================

CREATE TABLE IF NOT EXISTS decision_alerts (
    user_id    UUID PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    rule_enc   TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
