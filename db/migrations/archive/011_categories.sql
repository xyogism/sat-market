-- =============================================================================
-- Migration 011: the categorizer's saved choices (account hub)
-- =============================================================================
-- Safe to run more than once. The same statements are at the bottom of
-- db/init.sql (fresh installs). To apply by hand on an existing database:
--
--   docker compose exec -T db psql -U satmarket < db/migrations/011_categories.sql
--
-- What it adds (both tables are per user, ON DELETE CASCADE, encrypted like
-- the rest of the account: AES-256-GCM "v1.<b64url>" bound to the user and the
-- purpose, see web/src/lib/server/crypto.ts):
--   * category_overrides: "this ONE movement is a gift / lost / spending...".
--     key_enc = the timeline key ("bank:<id>", "exchange:<id>", "wallet:<id>"),
--     key_hmac = its keyed hash (unique per user, findable without decrypting),
--     category_enc = the category the user chose (purpose category.override).
--   * category_rules: "everything whose description contains STARBUCKS is
--     spending / coffee". rule_enc = {field, pattern, category, ...}
--     (purpose category.rule:<row id>); applied to every future import because
--     the categorizer runs on read, not at import time.
-- Nothing else changes: categories themselves are computed from the timeline
-- (banks, exchanges, wallets, matched transfers), never stored.
-- =============================================================================

CREATE TABLE IF NOT EXISTS category_overrides (
    user_id      UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    key_hmac     TEXT NOT NULL,
    key_enc      TEXT NOT NULL,
    category_enc TEXT NOT NULL,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, key_hmac)
);

CREATE TABLE IF NOT EXISTS category_rules (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    rule_enc   TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS category_rules_user_idx ON category_rules (user_id, created_at);
