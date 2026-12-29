-- 049: agreements an assistant uploaded through the MCP server, waiting for review (patch 63). Idempotent.
--   mcp_staged_documents  one row per agreement file an assistant sent with upload_document: the reader's draft
--                         (terms, lender, product, last 4, skip reason; the masked text) encrypted in draft_enc, a
--                         keyed hash of the file bytes (a re-upload of the same file updates the row), and its
--                         status: 'staged' (waiting), 'saved' (review_agreement confirmed or linked it; agreement_id
--                         is the saved agreement) or 'skipped'. Nothing is deleted by the assistant tools; the user's
--                         undo of a review puts the row back to 'staged'.
--   The new 'debts' token scope (mcp_tokens.scopes) needs no schema change: it is off on every token until the user
--   turns it on under Account -> Connected assistants.
CREATE TABLE IF NOT EXISTS mcp_staged_documents (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    token_id     UUID REFERENCES mcp_tokens (id) ON DELETE SET NULL,
    token_name   TEXT NOT NULL,
    kind         TEXT NOT NULL CHECK (kind IN ('agreement')),
    file_hmac    TEXT NOT NULL,
    draft_enc    TEXT NOT NULL,
    status       TEXT NOT NULL DEFAULT 'staged' CHECK (status IN ('staged', 'saved', 'skipped')),
    agreement_id UUID,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    decided_at   TIMESTAMPTZ,
    UNIQUE (user_id, file_hmac)
);
CREATE INDEX IF NOT EXISTS mcp_staged_documents_user_idx ON mcp_staged_documents (user_id, status, created_at DESC);
