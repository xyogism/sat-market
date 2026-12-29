-- 045: strict transfer pairs (patch 50). Idempotent.
--   assistant_changes.status 'stale': a pending proposal that no longer holds under the current rules (an automatic
--   transfer pair that fails the strict same-amount / same-unit / one-to-one test). Kept for history, out of the deck.
--   transactions.btc_sats backfill: rows that state their own bitcoin amount (Robinhood Crypto "Withdrawal of
--   0.013371 BTC", or a BTC quantity) get it exactly instead of nothing or a price-derived estimate.
--   assistant_changes.status 'withdrawn': a proposal its own assistant took back (withdraw_proposal).
--   mcp_tokens.auto_apply_threshold: writes from this token at or above this confidence (0-1) are applied directly,
--   even when the token is suggest-only. NULL (the default, for existing and new tokens) = never: the owner opts a
--   token in by setting a threshold on Connected assistants. assistant_changes.auto_applied marks them for the daily
--   "auto-applied" list with one-click undo.
ALTER TABLE assistant_changes DROP CONSTRAINT IF EXISTS assistant_changes_status_check;
ALTER TABLE assistant_changes ADD CONSTRAINT assistant_changes_status_check CHECK (status IN ('applied', 'proposed', 'undone', 'rejected', 'superseded', 'stale', 'withdrawn'));
ALTER TABLE mcp_tokens ADD COLUMN IF NOT EXISTS auto_apply_threshold REAL;
ALTER TABLE mcp_tokens ALTER COLUMN auto_apply_threshold DROP DEFAULT;
ALTER TABLE mcp_tokens DROP CONSTRAINT IF EXISTS mcp_tokens_auto_apply_threshold_check;
ALTER TABLE mcp_tokens ADD CONSTRAINT mcp_tokens_auto_apply_threshold_check CHECK (auto_apply_threshold IS NULL OR (auto_apply_threshold >= 0.5 AND auto_apply_threshold <= 1));
ALTER TABLE assistant_changes ADD COLUMN IF NOT EXISTS auto_applied BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS assistant_changes_auto_idx ON assistant_changes (user_id, created_at DESC) WHERE auto_applied;

-- strike_overlap_splits (patch 50): a Plaid "STRIKE checking" CONVERSION / TRANSFER row hidden as the same movement as a
-- Strike CSV / API buy or sell (lib/timeline/twins.ts strikeConversionTwins) that the user split apart ("unmerge"):
-- the two are shown and counted separately from then on. Deleting the row ("remerge") lets them merge again.
CREATE TABLE IF NOT EXISTS strike_overlap_splits (
    user_id        UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    bank_tx_id     UUID NOT NULL REFERENCES transactions (id) ON DELETE CASCADE,
    exchange_tx_id UUID NOT NULL REFERENCES exchange_txs (id) ON DELETE CASCADE,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, bank_tx_id, exchange_tx_id)
);

UPDATE transactions
   SET btc_sats = round(abs(quantity) * 100000000)::bigint, btc_derived = false
 WHERE upper(coalesce(ticker, '')) IN ('BTC', 'BTC-USD', 'XBT', 'BTCUSD') AND quantity IS NOT NULL AND quantity <> 0
   AND (btc_sats IS NULL OR btc_derived);

UPDATE transactions
   SET btc_sats = round(substring(description FROM '([0-9]{1,6}(?:\.[0-9]{1,8})?)[0-9]*\s*(?:[Bb][Tt][Cc]|[Bb]itcoin)\M')::numeric * 100000000)::bigint,
       btc_derived = false
 WHERE description ~* '[0-9]{1,6}(\.[0-9]+)?\s*(btc|bitcoin)\M'
   AND (btc_sats IS NULL OR btc_derived);
