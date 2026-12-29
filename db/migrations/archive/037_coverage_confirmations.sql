-- 037: "Confirm no transactions" (patch 38). Idempotent.
--   coverage_confirmations  per user, account (the identity key, acct:<inst>:<id>; no names or numbers) and period:
--                           the user says nothing happened then. A known zero, distinct from unknown: the period
--                           counts as covered in the completeness score, Flows, Books and "what to upload next".
--                           Undo deletes the row.
CREATE TABLE IF NOT EXISTS coverage_confirmations (
    user_id     UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    account_key TEXT NOT NULL,
    from_day    DATE NOT NULL,
    to_day      DATE NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, account_key, from_day, to_day),
    CHECK (from_day <= to_day)
);
