-- =============================================================================
-- Migration 023: wallet finder runs (background jobs with progress) and a lookup cache for resume
-- =============================================================================
-- Safe to run more than once. To apply by hand on an existing database:
--   docker compose exec -T db psql -U satmarket < db/migrations/023_finder_runs.sql
--
-- finder_runs   one row per finder run: queued -> running -> done | failed, start / end / heartbeat times,
--               per-chain lookup counts with the first few error messages (never addresses or txids), the
--               result summary. A running row whose heartbeat stopped (the web process restarted) is resumed
--               by the worker's trigger.
-- finder_cache  answers already fetched during a run (a tx by id, an address's history), encrypted, keyed by
--               an HMAC: a resumed run doesn't ask the explorers again.

CREATE TABLE IF NOT EXISTS finder_runs (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    status       TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed')),
    depth        INTEGER NOT NULL DEFAULT 2,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    started_at   TIMESTAMPTZ,
    finished_at  TIMESTAMPTZ,
    heartbeat_at TIMESTAMPTZ,
    attempts     INTEGER NOT NULL DEFAULT 0,
    stats        JSONB NOT NULL DEFAULT '{}'::jsonb,
    summary      JSONB,
    error        TEXT
);
CREATE INDEX IF NOT EXISTS finder_runs_user_idx ON finder_runs (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS finder_runs_open_idx ON finder_runs (status) WHERE status IN ('queued', 'running');

CREATE TABLE IF NOT EXISTS finder_cache (
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    chain      TEXT NOT NULL,
    kind       TEXT NOT NULL CHECK (kind IN ('tx', 'addr', 'hist')),
    key_hmac   TEXT NOT NULL,
    value_enc  TEXT NOT NULL,
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, chain, kind, key_hmac)
);
