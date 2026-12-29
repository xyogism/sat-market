-- 033: platform / product / legal holder / owner hierarchy (patch 22), on top of 027's account identity.
-- A platform (the brand the user signs in to: Fold, Chase, Robinhood) holds products (a prepaid card, a deposit
-- account, bitcoin custody, a brokerage account, a credit card, a loan, a merchant payout account, ...). Each product
-- has a legal holder (who actually holds the funds or the debt: Fold's card is issued by a partner bank), a protection
-- type, a top class (bitcoin / property / claim / liability / contingent) and an owner entity (a person, a joint
-- owner, or a business: sole prop, LLC, corporation). Products are derived from the identity layer (027 overrides
-- included) by lib/platforms/sync.ts; a user's edits are kept (edited = true) and never overwritten. Nothing here is a
-- name, number or amount: owner labels are encrypted, account keys are the identity layer's keys. Idempotent.
CREATE TABLE IF NOT EXISTS owners (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    kind       TEXT NOT NULL CHECK (kind IN ('person', 'joint', 'sole-prop', 'llc', 'corp', 'business', 'trust')),
    label_enc  TEXT,
    is_default BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS owners_default ON owners (user_id) WHERE is_default;
CREATE INDEX IF NOT EXISTS owners_user ON owners (user_id);

CREATE TABLE IF NOT EXISTS platforms (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- The institution registry id (lib/institutions/registry.ts) or the identity layer's slug.
    platform_key TEXT NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, platform_key)
);

CREATE TABLE IF NOT EXISTS products (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id            UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    platform_id        UUID NOT NULL REFERENCES platforms (id) ON DELETE CASCADE,
    owner_id           UUID REFERENCES owners (id) ON DELETE SET NULL,
    -- The identity layer's account key (stable across syncs; merges / splits in 027 change it).
    account_key        TEXT NOT NULL,
    product_type       TEXT NOT NULL CHECK (product_type IN ('prepaid-card', 'debit-card', 'deposit', 'btc-custody', 'brokerage', 'crypto', 'credit-card', 'loan', 'line-of-credit', 'bnpl', 'self-custody', 'p2p', 'business-checking', 'merchant-processor', 'business-card', 'payroll', 'other')),
    legal_holder       TEXT,
    legal_holder_verified BOOLEAN NOT NULL DEFAULT false,
    protection         TEXT NOT NULL DEFAULT 'unknown' CHECK (protection IN ('fdic', 'fdic-pass-through', 'ncua', 'sipc', 'none', 'unknown')),
    top_class          TEXT NOT NULL CHECK (top_class IN ('bitcoin', 'property', 'claim', 'liability', 'contingent')),
    -- The user changed type / holder / protection / owner: sync keeps their values.
    edited             BOOLEAN NOT NULL DEFAULT false,
    -- The account is gone from the identity layer (sources removed): kept, flagged, restorable.
    orphaned_at        TIMESTAMPTZ,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, account_key)
);
CREATE INDEX IF NOT EXISTS products_platform ON products (platform_id);

-- Which sources (identity source ids: upload:…, plaid:…, exchange:…) feed a product.
CREATE TABLE IF NOT EXISTS product_sources (
    product_id UUID NOT NULL REFERENCES products (id) ON DELETE CASCADE,
    user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    source_id  TEXT NOT NULL,
    PRIMARY KEY (product_id, source_id)
);
CREATE INDEX IF NOT EXISTS product_sources_user ON product_sources (user_id, source_id);
