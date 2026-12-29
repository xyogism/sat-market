-- Patch 41. Idempotent.
-- transactions.btc_sats: the bitcoin side of a dollar row, when the file says (a Strike activity export's
-- "Amount BTC"; or "Amount USD" / "BTC Price" when only the rate is given: btc_derived). Lets the transfer matcher pair
-- a Strike send / receive with the wallet transaction by sats.
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS btc_sats BIGINT;
ALTER TABLE transactions ADD COLUMN IF NOT EXISTS btc_derived BOOLEAN NOT NULL DEFAULT false;

-- One-off data repairs run once per user (lib/backfill): name, when, and counts only (no row contents).
CREATE TABLE IF NOT EXISTS user_backfills (
    user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name    TEXT NOT NULL,
    done_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    result  JSONB NOT NULL DEFAULT '{}',
    PRIMARY KEY (user_id, name)
);
