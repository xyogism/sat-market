-- 053: BTCPay Server as an account source (patch 71). Idempotent. The same statements are at the bottom of db/init.sql.
--   docker compose exec -T db psql -U satmarket < db/migrations/053_btcpay.sql
--   btcpay_links     one linked BTCPay store per user. The server URL, the Greenfield API key (view-only permissions)
--                    and the store id / name are encrypted (AES-256-GCM, AAD "user:<uuid>|btcpay.<field>"); only
--                    key_last4 is shown. mode 'account' = the store's on-chain wallet is an account (exchange_accounts
--                    client_id / source 'btcpay-api', one row per wallet transaction, external id 'btcpay:tx:<txid>');
--                    mode 'labels' = only labels and invoices (a watch-only xpub wallet tracks the coins).
--                    permissions_unchecked: BTCPay didn't let the key read its own permission list.
--                    applied: keyed hashes of the labels BTCPay already added once, so a label the user removes
--                    is not put back by the next sync.
--   btcpay_invoices  the store's invoices, one encrypted JSON per invoice (id, amount, currency, status, order id,
--                    item description, created / paid time, on-chain payment txids); buyer data is never stored.
--                    Keyed by a keyed hash of the invoice id, so a re-sync replaces instead of adding.
-- Labels from BTCPay go to the existing labels table (free-form tags, source 'btcpay').
CREATE TABLE IF NOT EXISTS btcpay_links (
    user_id               UUID PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
    url_enc               TEXT NOT NULL,
    key_enc               TEXT NOT NULL,
    key_last4             TEXT NOT NULL,
    store_id_enc          TEXT NOT NULL,
    store_name_enc        TEXT,
    mode                  TEXT NOT NULL DEFAULT 'account' CHECK (mode IN ('account', 'labels')),
    status                TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'invalid_key', 'error')),
    error_code            TEXT,
    sources               JSONB NOT NULL DEFAULT '{}'::jsonb,
    balance_sats          BIGINT,
    permissions_unchecked BOOLEAN NOT NULL DEFAULT false,
    applied               TEXT[] NOT NULL DEFAULT '{}',
    last_synced_at        TIMESTAMPTZ,
    last_attempt_at       TIMESTAMPTZ,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS btcpay_invoices (
    user_id      UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    invoice_hmac TEXT NOT NULL,
    data_enc     TEXT NOT NULL,
    paid         BOOLEAN NOT NULL DEFAULT false,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, invoice_hmac)
);
