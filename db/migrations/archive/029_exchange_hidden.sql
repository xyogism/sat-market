-- Patch 15: API rows an exchange export already holds are HIDDEN, not deleted, and can be restored.
-- hidden_reason: 'twin' (the same movement as an export row, hidden_with = that row's external id) or 'covered'
-- (inside an export whose running balance reproduces from its own rows: an amount under the export's 6-decimal grid,
-- a fill the export prints as one trade). kept: the user restored it; never hidden again. Idempotent.
ALTER TABLE exchange_txs ADD COLUMN IF NOT EXISTS hidden_reason TEXT CHECK (hidden_reason IN ('twin', 'covered'));
ALTER TABLE exchange_txs ADD COLUMN IF NOT EXISTS hidden_with TEXT;
ALTER TABLE exchange_txs ADD COLUMN IF NOT EXISTS hidden_at TIMESTAMPTZ;
ALTER TABLE exchange_txs ADD COLUMN IF NOT EXISTS kept BOOLEAN NOT NULL DEFAULT false;
