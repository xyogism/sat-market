-- 051: Assistant notes (patch 67). Idempotent.
--   assistant_notes  action items, questions and notices an assistant (an MCP token with the 'notes' scope) leaves for
--                    the user, shown under Link your data -> Assistant notes with an unread badge in the header. The
--                    user ticks done, dismisses, or answers with a short text the assistants read back (list_notes).
--     kind          action_item / question / notice
--     title_enc     the title, body (markdown) and answer are encrypted like every other free text (lib/notes/store.ts);
--     body_enc      title_hmac is a keyed hash of the normalized title, so an assistant re-adding the same open note
--     answer_enc    gets the existing one back instead of a duplicate
--     priority      high / normal / low
--     status        open / done / dismissed
--     created_by    the token name ('assistant:<name>' in the change log), or 'you'
--     account_ids   related account ids (list_accounts) and debt ids (list_debts), as given; due_date optional
--     answered_by   'you' or 'assistant:<token name>'; read_at: when the user last saw it (NULL = unread)
--   Every assistant write is logged in assistant_changes (kind 'debt', ops add_note / update_note, item key
--   note:<id>, before / after snapshots) and can be undone by the user under Account -> Connected assistants.
--   The new 'notes' token scope (mcp_tokens.scopes) needs no schema change: it is off on every token until the user
--   ticks "Note writes" for it. list_notes only needs 'read'.
CREATE TABLE IF NOT EXISTS assistant_notes (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    kind        TEXT NOT NULL CHECK (kind IN ('action_item', 'question', 'notice')),
    title_enc   TEXT NOT NULL,
    title_hmac  TEXT NOT NULL,
    body_enc    TEXT,
    priority    TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('high', 'normal', 'low')),
    status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'dismissed')),
    created_by  TEXT NOT NULL,
    token_id    UUID REFERENCES mcp_tokens (id) ON DELETE SET NULL,
    account_ids TEXT[] NOT NULL DEFAULT '{}',
    debt_ids    TEXT[] NOT NULL DEFAULT '{}',
    due_date    DATE,
    answer_enc  TEXT,
    answered_by TEXT,
    answered_at TIMESTAMPTZ,
    read_at     TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    decided_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS assistant_notes_user_idx ON assistant_notes (user_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS assistant_notes_title_idx ON assistant_notes (user_id, title_hmac);
