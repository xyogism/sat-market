-- 036: one account-level "Blockchain explorers & nodes" setting (patch 37). Idempotent.
--   chain_settings  per user: the BTC server (Electrum / Esplora), the public-fallback choice, the per-chain public
--                   opt-ins and the explorer API keys, encrypted by the app (AES-GCM, bound to the user) like
--                   finder_settings was. Read by wallet add / scan, the NECTA Map, the finder, its watch job, diagnostics.
-- Moving the old values over needs the app's DATA_ENCRYPTION_KEY, so this file only creates the table; the app moves
-- each user's finder settings (the account default) on first use and collapses wallet sources equal to it
-- (lib/chains/server.ts). The worker asks for that move for every user once at start (POST /api/internal/chain-settings).
CREATE TABLE IF NOT EXISTS chain_settings (
    user_id       UUID PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    settings_enc  TEXT NOT NULL,
    -- 'finder' / 'wallet' / 'default': where the first value came from (kept for support; no secrets)
    migrated_from TEXT NOT NULL DEFAULT 'default',
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
