-- 027: Account identity overrides (institution / account grouping): manual merges, splits, type, custodian and
-- opened-date edits per user. Only source ids and account keys (no names, numbers or amounts).
CREATE TABLE IF NOT EXISTS account_identity (
    user_id    UUID PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    overrides  JSONB NOT NULL DEFAULT '{}',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
