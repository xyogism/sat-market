-- 042: questions from assistants to the user, and superseded proposals (patch 46). Idempotent.
--   review_questions  an assistant's question about one or more transactions (MCP ask_user): the token that asked,
--                     the question, up to 5 suggested answers, the transaction ids and the evidence, all encrypted.
--                     It shows as a 'question' card in the review deck; the user's answer is a review decision
--                     (action 'answer', card_kind 'question'), so list_decisions and get_answers read it by seq.
--   assistant_changes  status 'superseded': every pending item of a proposal was replaced by a newer proposal from the
--                     same assistant on the same transaction and field (kept for history, never shown in the deck).
CREATE TABLE IF NOT EXISTS review_questions (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    token_id    UUID REFERENCES mcp_tokens (id) ON DELETE SET NULL,
    token_name  TEXT NOT NULL,
    body_enc    TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS review_questions_user_idx ON review_questions (user_id, created_at);

ALTER TABLE review_decisions DROP CONSTRAINT IF EXISTS review_decisions_action_check;
ALTER TABLE review_decisions ADD CONSTRAINT review_decisions_action_check CHECK (action IN ('approve', 'reject', 'fix', 'rule', 'note', 'answer'));
ALTER TABLE review_decisions DROP CONSTRAINT IF EXISTS review_decisions_card_kind_check;
ALTER TABLE review_decisions ADD CONSTRAINT review_decisions_card_kind_check CHECK (card_kind IN ('proposal', 'uncertain', 'rule', 'question'));
ALTER TABLE review_decisions ADD COLUMN IF NOT EXISTS question_id UUID;
CREATE INDEX IF NOT EXISTS review_decisions_question_idx ON review_decisions (user_id, question_id) WHERE question_id IS NOT NULL;

ALTER TABLE assistant_changes DROP CONSTRAINT IF EXISTS assistant_changes_status_check;
ALTER TABLE assistant_changes ADD CONSTRAINT assistant_changes_status_check CHECK (status IN ('applied', 'proposed', 'undone', 'rejected', 'superseded'));
CREATE INDEX IF NOT EXISTS assistant_changes_pending_idx ON assistant_changes (user_id, token_name) WHERE status = 'proposed';
