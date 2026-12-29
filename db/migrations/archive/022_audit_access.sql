-- =============================================================================
-- Migration 022: read-only "Audit access" API keys and the "Possible duplicates" report
-- =============================================================================
-- Safe to run more than once. To apply by hand on an existing database:
--   docker compose exec -T db psql -U satmarket < db/migrations/022_audit_access.sql
--
-- audit_keys          read-only Bearer keys for /api/audit/v1/* (GET only). Only an HMAC of the key is stored
--                     (key_hash); the key itself is shown once at creation. `prefix` finds the row; scopes limit
--                     what it reads; expires_at (default 7 days) and revoked_at end it.
-- audit_access_log    every request made with a key (allowed, refused, rate limited): what the user sees.
-- duplicate_hides     rows the user merged from the duplicates report: the extra copy is hidden from the
--                     Timeline / map (reversible: delete the finding's rows).
-- duplicate_ignores   findings the user marked "not a duplicate".

CREATE TABLE IF NOT EXISTS audit_keys (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name         TEXT NOT NULL,
    prefix       TEXT NOT NULL UNIQUE,
    key_hash     TEXT NOT NULL,
    scopes       TEXT[] NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at   TIMESTAMPTZ NOT NULL,
    revoked_at   TIMESTAMPTZ,
    last_used_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS audit_keys_user_idx ON audit_keys (user_id);

CREATE TABLE IF NOT EXISTS audit_access_log (
    id      BIGSERIAL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    key_id  UUID REFERENCES audit_keys (id) ON DELETE SET NULL,
    at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    method  TEXT NOT NULL,
    path    TEXT NOT NULL,
    status  INTEGER NOT NULL,
    note    TEXT
);
CREATE INDEX IF NOT EXISTS audit_access_log_user_idx ON audit_access_log (user_id, at DESC);

CREATE TABLE IF NOT EXISTS duplicate_hides (
    user_id     UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    item_key    TEXT NOT NULL,
    kept_key    TEXT,
    finding_key TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, item_key)
);

CREATE TABLE IF NOT EXISTS duplicate_ignores (
    user_id     UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    finding_key TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, finding_key)
);
