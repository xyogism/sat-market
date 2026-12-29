-- =============================================================================
-- Migration 010: a wallet's own blockchain data source (NECTA Map)
-- =============================================================================
-- Safe to run more than once. The same column is in the CREATE TABLE of
-- db/init.sql (fresh installs). To apply by hand on an existing database:
--
--   docker compose exec -T db psql -U satmarket < db/migrations/010_wallet_source.sql
--
-- What it adds:
--   * `wallets.source_enc`: the JSON {kind, url} of the user's OWN Esplora-compatible
--     server for this wallet ("server" = Sat Market's server asks it, "browser" = the
--     user's browser asks it), AES-256-GCM encrypted like the wallet's addresses
--     (bound to the user and to this wallet row: purpose `wallet.source:<id>`).
--     NULL = the default (ESPLORA_URL, mempool.space). Run 009 first if you haven't
--     (it's independent, but the numbering is the order the files were added).
-- =============================================================================

ALTER TABLE wallets ADD COLUMN IF NOT EXISTS source_enc TEXT;
