-- =============================================================================
-- Migration 021: Wallet finder ("Find my old wallets", reconstructed wallets)
-- =============================================================================
-- Safe to run more than once. To apply by hand on an existing database:
--   docker compose exec -T db psql -U satmarket < db/migrations/021_wallet_finder.sql
--
-- Exports (Koinly, Exodus, Etherscan/BscScan CSVs) are only CLUES: addresses and tx hashes become seeds;
-- the chain is resolved and is the source of truth. No export row is ever stored as a transaction here.
--
-- finder_settings    per user: BTC Electrum server, chains allowed to use public explorers (opt-in),
--                    optional explorer API keys, expansion depth. All in settings_enc (encrypted JSON).
-- finder_seeds       clues from exports, unique by (chain, kind, value) through a blind index.
-- finder_clusters    candidate wallets (one cluster = one candidate), with review status.
-- finder_addresses   candidate addresses, unique by (chain, address); wallet_id once accepted into a
--                    BTC watch-only wallet (attached to an existing wallet if it already owned it).
-- onchain_txs        fetched on-chain txs (cache + the history of accepted non-BTC addresses), unique by
--                    (chain, txid, log index; -1 = the whole tx).
-- wallets.origin     'manual' | 'reconstructed'; wallets.confidence for reconstructed ones (low = dashed).

CREATE TABLE IF NOT EXISTS finder_settings (
    user_id      UUID PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    settings_enc TEXT NOT NULL,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS finder_seeds (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    chain      TEXT NOT NULL,
    kind       TEXT NOT NULL CHECK (kind IN ('address', 'tx')),
    value_hmac TEXT NOT NULL,
    seed_enc   TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, chain, kind, value_hmac)
);

CREATE TABLE IF NOT EXISTS finder_clusters (
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    key        TEXT NOT NULL,
    chain      TEXT NOT NULL,
    info_enc   TEXT NOT NULL,                  -- label, groups, txids
    confidence TEXT NOT NULL CHECK (confidence IN ('high', 'medium', 'low')),
    coinjoin   BOOLEAN NOT NULL DEFAULT false,
    exchange   BOOLEAN NOT NULL DEFAULT false,
    status     TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, key)
);

CREATE TABLE IF NOT EXISTS finder_addresses (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    chain        TEXT NOT NULL,
    address_hmac TEXT NOT NULL,
    address_enc  TEXT NOT NULL,
    cluster_key  TEXT NOT NULL,
    status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
    confidence   TEXT NOT NULL CHECK (confidence IN ('high', 'medium', 'low')),
    evidence_enc TEXT NOT NULL,
    first_seen   TIMESTAMPTZ,
    last_seen    TIMESTAMPTZ,
    wallet_id    UUID REFERENCES wallets (id) ON DELETE SET NULL,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, chain, address_hmac)
);
CREATE INDEX IF NOT EXISTS finder_addresses_cluster ON finder_addresses (user_id, cluster_key);

CREATE TABLE IF NOT EXISTS onchain_txs (
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    chain      TEXT NOT NULL,
    txid_hmac  TEXT NOT NULL,
    log_index  INTEGER NOT NULL DEFAULT -1,
    tx_enc     TEXT NOT NULL,
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, chain, txid_hmac, log_index)
);

ALTER TABLE wallets ADD COLUMN IF NOT EXISTS origin TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE wallets ADD COLUMN IF NOT EXISTS confidence TEXT;
DO $$ BEGIN
    ALTER TABLE wallets ADD CONSTRAINT wallets_origin_check CHECK (origin IN ('manual', 'reconstructed'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
