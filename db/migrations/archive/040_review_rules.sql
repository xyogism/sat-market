-- 040: the review deck and the rules engine (patch 42). Idempotent.
--   rules             "Everything like this is ...": conditions and actions (encrypted: they can hold merchant or
--                     people's names), priority, enabled, status (active / proposed by an assistant, waiting for the
--                     user / rejected), who made it ('user' or 'assistant:<token name>'), the review decisions it came
--                     from, its last backtest (counts only), and when it went live / was run on past transactions.
--                     A rule applies at read time, below anything set on a transaction itself (never over a choice
--                     made by hand); to transactions first seen after it went live, and to older ones once run on them.
--   rule_seen         when Sat Market first saw each transaction (an HMAC of its id, no contents): "new at import".
--   review_decisions  the user's approvals, rejections, fixes, rules and notes in the review deck, in order (seq is
--                     the cursor of the MCP list_decisions tool); the details (ids, values, note) are encrypted.
CREATE TABLE IF NOT EXISTS rules (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id        UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    rule_enc       TEXT NOT NULL,
    priority       INTEGER NOT NULL DEFAULT 0,
    enabled        BOOLEAN NOT NULL DEFAULT true,
    status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'proposed', 'rejected')),
    created_by     TEXT NOT NULL DEFAULT 'user',
    decision_ids   UUID[] NOT NULL DEFAULT '{}',
    backtest       JSONB,
    activated_at   TIMESTAMPTZ,
    applied_past_at TIMESTAMPTZ,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rules_user_idx ON rules (user_id, status);

CREATE TABLE IF NOT EXISTS rule_seen (
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    key_hmac   TEXT NOT NULL,
    first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, key_hmac)
);

CREATE TABLE IF NOT EXISTS review_decisions (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    seq         BIGSERIAL,
    user_id     UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    action      TEXT NOT NULL CHECK (action IN ('approve', 'reject', 'fix', 'rule', 'note')),
    card_kind   TEXT NOT NULL CHECK (card_kind IN ('proposal', 'uncertain', 'rule')),
    card_hmac   TEXT NOT NULL,
    token_name  TEXT,
    change_id   UUID,
    rule_id     UUID,
    detail_enc  TEXT NOT NULL,
    undone_at   TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS review_decisions_seq_idx ON review_decisions (seq);
CREATE INDEX IF NOT EXISTS review_decisions_user_idx ON review_decisions (user_id, seq);
