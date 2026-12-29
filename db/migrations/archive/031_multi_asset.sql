-- =============================================================================
-- Migration 031: every coin and token, not just bitcoin (patch 20).
--
--   crypto_assets   the asset registry, global and generic: a coin by its ticker ("ETH"), a token by chain +
--                   contract ("bsc:0x55d3…"), anything not recognized stored with kind 'unknown' and flagged, never
--                   dropped. No user data in it (tickers / contracts only).
--   exchange_txs    + asset (registry key), the exact amount (NUMERIC, signed, no float), decimals, chain, the fee
--                   as its own field (fee_amount + fee_asset), trade_group (the legs of one swap / trade),
--                   income_kind (staking, interest, reward, airdrop, cashback, referral, mining, rebate, other),
--                   source_kind (the source's own kind name), kind_unknown (a kind we don't recognize: kept, flagged)
--                   and internal (a move inside the account, e.g. into Earn or a lockup: stored, changes no holding).
--                   Bitcoin rows keep sats as the source of truth: a trigger keeps amount = sats / 1e8 for asset
--                   'BTC' (and fills USD for the dollar-only kinds), so the existing writers need no change.
--   wallet_txs      + asset / chain (watch-only wallets are bitcoin: defaults 'BTC' / 'btc').
--   transfer_links  + asset (what moved between the two sides; NULL = bitcoin or dollars, as before).
--   asset_prices    a price cache per asset and day (USD), filled by price sources; empty means "no price":
--                   nothing is ever valued without a row here (bitcoin is priced from bars_1d as before).
--   asset_lots      ready for cost basis (not filled by this patch): one acquisition lot per row that brought an
--                   asset in, with its USD cost at the time, what remains, and the transfer that moved it.
--
-- Backfill: existing rows become asset 'BTC' with amount = sats / 1e8 (sats unchanged), the dollar-only kinds
-- (fiat-deposit / fiat-withdrawal / fiat-receive) asset 'USD' with amount = ± usd. Idempotent.
--   docker compose exec -T db psql -U satmarket < db/migrations/031_multi_asset.sql
-- =============================================================================

CREATE TABLE IF NOT EXISTS crypto_assets (
    asset_key  TEXT PRIMARY KEY,                       -- "BTC", "ETH", "USD", "bsc:0x55d3…" (chain:contract, lower case)
    symbol     TEXT NOT NULL,
    name       TEXT,
    chain      TEXT,                                   -- native chain of a coin, or the token's chain
    contract   TEXT,                                   -- tokens only (lower case)
    decimals   SMALLINT CHECK (decimals IS NULL OR decimals BETWEEN 0 AND 36),
    kind       TEXT NOT NULL CHECK (kind IN ('btc', 'fiat', 'coin', 'token', 'unknown')),
    first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO crypto_assets (asset_key, symbol, name, chain, decimals, kind) VALUES
    ('BTC', 'BTC', 'Bitcoin', 'btc', 8, 'btc'),
    ('USD', 'USD', 'US dollar', NULL, 2, 'fiat')
ON CONFLICT (asset_key) DO NOTHING;

ALTER TABLE exchange_txs ADD COLUMN IF NOT EXISTS asset TEXT NOT NULL DEFAULT 'BTC';
ALTER TABLE exchange_txs ADD COLUMN IF NOT EXISTS amount NUMERIC;
ALTER TABLE exchange_txs ADD COLUMN IF NOT EXISTS decimals SMALLINT;
ALTER TABLE exchange_txs ADD COLUMN IF NOT EXISTS chain TEXT;
ALTER TABLE exchange_txs ADD COLUMN IF NOT EXISTS fee_amount NUMERIC;
ALTER TABLE exchange_txs ADD COLUMN IF NOT EXISTS fee_asset TEXT;
ALTER TABLE exchange_txs ADD COLUMN IF NOT EXISTS trade_group TEXT;
ALTER TABLE exchange_txs ADD COLUMN IF NOT EXISTS income_kind TEXT;
ALTER TABLE exchange_txs ADD COLUMN IF NOT EXISTS source_kind TEXT;               -- the source's own kind ("crypto_viban_exchange")
ALTER TABLE exchange_txs ADD COLUMN IF NOT EXISTS kind_unknown BOOLEAN NOT NULL DEFAULT false;  -- not recognized: stored, flagged
ALTER TABLE exchange_txs ADD COLUMN IF NOT EXISTS internal BOOLEAN NOT NULL DEFAULT false;      -- inside the account (Earn, lockup): no holding changes
DO $$ BEGIN
    ALTER TABLE exchange_txs ADD CONSTRAINT exchange_txs_income_kind_check
        CHECK (income_kind IS NULL OR income_kind IN ('staking', 'interest', 'reward', 'airdrop', 'cashback', 'referral', 'mining', 'rebate', 'other'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Bitcoin rows: amount follows sats (the BTC source of truth); dollar-only kinds: asset USD, amount ± usd.
CREATE OR REPLACE FUNCTION exchange_txs_amount_fill() RETURNS trigger AS $$
BEGIN
    IF NEW.kind IN ('fiat-deposit', 'fiat-withdrawal', 'fiat-receive') AND NEW.asset = 'BTC' AND NEW.sats = 0 THEN
        NEW.asset := 'USD';
    END IF;
    -- (an internal / unrecognized bitcoin row is a leg with its own exact amount and sats = 0)
    IF NEW.asset = 'BTC' AND (NEW.amount IS NULL OR NOT (NEW.internal OR NEW.kind_unknown)) THEN
        NEW.amount := NEW.sats::numeric / 100000000;
        NEW.decimals := 8;
    ELSIF NEW.asset = 'USD' AND NEW.kind IN ('fiat-deposit', 'fiat-withdrawal', 'fiat-receive') THEN
        NEW.amount := CASE WHEN NEW.kind = 'fiat-withdrawal' THEN -abs(COALESCE(NEW.usd, 0)) ELSE abs(COALESCE(NEW.usd, 0)) END;
        NEW.decimals := 2;
    END IF;
    IF NEW.amount IS NULL THEN
        RAISE EXCEPTION 'exchange_txs.amount is required for asset %', NEW.asset;
    END IF;
    RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS exchange_txs_amount_fill ON exchange_txs;
CREATE TRIGGER exchange_txs_amount_fill BEFORE INSERT OR UPDATE OF asset, sats, usd, kind, amount ON exchange_txs
    FOR EACH ROW EXECUTE FUNCTION exchange_txs_amount_fill();

-- Backfill (only rows not done yet, so re-running touches nothing).
UPDATE exchange_txs SET asset = 'USD' WHERE amount IS NULL AND sats = 0 AND kind IN ('fiat-deposit', 'fiat-withdrawal', 'fiat-receive');
UPDATE exchange_txs SET amount = sats::numeric / 100000000 WHERE amount IS NULL;
CREATE INDEX IF NOT EXISTS exchange_txs_user_asset_idx ON exchange_txs (user_id, asset);

ALTER TABLE wallet_txs ADD COLUMN IF NOT EXISTS asset TEXT NOT NULL DEFAULT 'BTC';
ALTER TABLE wallet_txs ADD COLUMN IF NOT EXISTS chain TEXT NOT NULL DEFAULT 'btc';

ALTER TABLE transfer_links ADD COLUMN IF NOT EXISTS asset TEXT;

CREATE TABLE IF NOT EXISTS asset_prices (
    asset_key TEXT NOT NULL REFERENCES crypto_assets (asset_key) ON DELETE CASCADE,
    day       DATE NOT NULL,
    usd       NUMERIC NOT NULL CHECK (usd >= 0),
    source    TEXT NOT NULL,                           -- where the price came from (a feed's name); never guessed
    PRIMARY KEY (asset_key, day)
);

CREATE TABLE IF NOT EXISTS asset_lots (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    asset         TEXT NOT NULL,
    source_kind   TEXT NOT NULL CHECK (source_kind IN ('exchange', 'wallet')),
    source_row    UUID NOT NULL,                       -- exchange_txs.id / wallet_txs.id that brought it in
    acquired_at   TIMESTAMPTZ NOT NULL,
    quantity      NUMERIC NOT NULL CHECK (quantity > 0),
    cost_usd      NUMERIC,                             -- USD at acquisition; NULL = no price (never invented)
    cost_source   TEXT,                                -- 'trade' (the exchange's own number), 'price', 'income', 'manual'
    remaining     NUMERIC NOT NULL,
    moved_by      UUID REFERENCES transfer_links (id) ON DELETE SET NULL,  -- a transfer carried it (not a disposal)
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, source_kind, source_row)
);
CREATE INDEX IF NOT EXISTS asset_lots_user_asset_idx ON asset_lots (user_id, asset, acquired_at);
