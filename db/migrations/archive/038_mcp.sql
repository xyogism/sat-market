-- 038: Sat Market MCP server (patch 39). Idempotent.
--   mcp_tokens              "Connected assistants": a per-account bearer token for /api/mcp. Only an HMAC of the
--                           token is stored (shown once); scopes read / categorize / label (writes opt-in);
--                           suggest_only = writes become proposals in a review queue instead of being applied.
--   *.source                who made a saved choice: NULL = the user in the app, 'assistant:<token name>' = an
--                           assistant (the UI shows "suggested by assistant" with undo / review).
--   counterparty_overrides  "the other side of this movement is ..." set by hand or by an assistant (encrypted).
--   assistant_changes       every assistant write (applied or proposed) with its token name: the audit log, the
--                           undo data (before / after, encrypted) and the review queue. No names or numbers in
--                           the plain columns.
CREATE TABLE IF NOT EXISTS mcp_tokens (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name         TEXT NOT NULL,
    prefix       TEXT NOT NULL UNIQUE,
    token_hash   TEXT NOT NULL,
    scopes       TEXT[] NOT NULL,
    suggest_only BOOLEAN NOT NULL DEFAULT false,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_used_at TIMESTAMPTZ,
    revoked_at   TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS mcp_tokens_user_idx ON mcp_tokens (user_id);

ALTER TABLE category_overrides ADD COLUMN IF NOT EXISTS source TEXT;
ALTER TABLE labels ADD COLUMN IF NOT EXISTS source TEXT;
ALTER TABLE transfer_links ADD COLUMN IF NOT EXISTS source TEXT;

CREATE TABLE IF NOT EXISTS counterparty_overrides (
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    key_hmac   TEXT NOT NULL,
    key_enc    TEXT NOT NULL,
    name_enc   TEXT NOT NULL,
    source     TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, key_hmac)
);

CREATE TABLE IF NOT EXISTS assistant_changes (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    token_id   UUID REFERENCES mcp_tokens (id) ON DELETE SET NULL,
    token_name TEXT NOT NULL,
    tool       TEXT NOT NULL,
    status     TEXT NOT NULL CHECK (status IN ('applied', 'proposed', 'undone', 'rejected')),
    summary    TEXT NOT NULL,
    change_enc TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    decided_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS assistant_changes_user_idx ON assistant_changes (user_id, created_at DESC);
