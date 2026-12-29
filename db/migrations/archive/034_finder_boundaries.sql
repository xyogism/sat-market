-- 034: Wallet finder boundaries (patch 24). Idempotent.
--   finder_runs      status gains 'cancelled' (the user stopped it; the worker never resumes it), kind says what
--                    the run does: 'run' (look up the chain), 'recluster' (re-apply the rules to cached lookups, no
--                    explorer calls) or 'watch' (cheap re-check of accepted wallets for new activity); progress holds
--                    the frontier / lookup rate / ETA / budget (counts only, never addresses or txids).
--   finder_addresses hop (distance from the seeds), via (seed / export-tx / mark / common-input / change) and
--                    flags_enc (behaviour reasons noted on the address, encrypted).
--   finder_marks     the user's marks: an address is 'mine', 'not-mine', 'exchange' (name_enc = which) or 'service'.
--                    Keyed by the address HMAC, the address itself encrypted; respected by every later run.
--   finder_settings  watched_at: when the "watch my wallets" schedule last ran.
ALTER TABLE finder_runs DROP CONSTRAINT IF EXISTS finder_runs_status_check;
ALTER TABLE finder_runs ADD CONSTRAINT finder_runs_status_check CHECK (status IN ('queued', 'running', 'done', 'failed', 'cancelled'));
ALTER TABLE finder_runs ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'run';
ALTER TABLE finder_runs DROP CONSTRAINT IF EXISTS finder_runs_kind_check;
ALTER TABLE finder_runs ADD CONSTRAINT finder_runs_kind_check CHECK (kind IN ('run', 'recluster', 'watch'));
ALTER TABLE finder_runs ADD COLUMN IF NOT EXISTS progress JSONB;

ALTER TABLE finder_addresses ADD COLUMN IF NOT EXISTS hop INTEGER;
ALTER TABLE finder_addresses ADD COLUMN IF NOT EXISTS via TEXT;
ALTER TABLE finder_addresses ADD COLUMN IF NOT EXISTS flags_enc TEXT;

CREATE TABLE IF NOT EXISTS finder_marks (
    user_id      UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    chain        TEXT NOT NULL,
    address_hmac TEXT NOT NULL,
    address_enc  TEXT NOT NULL,
    mark         TEXT NOT NULL CHECK (mark IN ('mine', 'not-mine', 'exchange', 'service')),
    name_enc     TEXT,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, chain, address_hmac)
);

ALTER TABLE finder_settings ADD COLUMN IF NOT EXISTS watched_at TIMESTAMPTZ;
