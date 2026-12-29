-- 047: account open / close dates, card-number aliases, per-account debt terms and status (patch 52). Idempotent.
--   account_dates         per account key: opened_on / closed_on (both nullable) and where they came from
--                         (dates_source: "you entered", "agreements index", the CSV's date_source text). Coverage
--                         doesn't count months before opened_on or after closed_on as missing.
--   account_last4_aliases more last-4s for one account (a card whose number changed). Payments from checking to any
--                         of them count toward that account. Four digits only, never a full number.
--   debt_account_status   one row per lender + last 4 from a debt-status CSV upload (upserted). Informational:
--                         governing law, arbitration forum, status, days past due, balance as of a date, collector,
--                         settlement offer and its expiry, the next deadline. lender and collector are encrypted;
--                         lender_key is a blind index of the normalized lender (the upsert key with last4).
CREATE TABLE IF NOT EXISTS account_dates (
    user_id       UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    account_key   TEXT NOT NULL,
    opened_on     DATE,
    closed_on     DATE,
    dates_source  TEXT,
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, account_key),
    CHECK (opened_on IS NULL OR closed_on IS NULL OR opened_on <= closed_on)
);

CREATE TABLE IF NOT EXISTS account_last4_aliases (
    user_id      UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    account_key  TEXT NOT NULL,
    last4        TEXT NOT NULL CHECK (last4 ~ '^[0-9]{4}$'),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, account_key, last4)
);
CREATE INDEX IF NOT EXISTS account_last4_aliases_last4_idx ON account_last4_aliases (user_id, last4);

CREATE TABLE IF NOT EXISTS debt_account_status (
    id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id                     UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    lender_key                  TEXT NOT NULL,
    lender_enc                  TEXT NOT NULL,
    last4                       TEXT CHECK (last4 IS NULL OR last4 ~ '^[0-9]{4}$'),
    governing_law               TEXT,
    arbitration_forum           TEXT,
    arbitration_opt_out_passed  BOOLEAN,
    status                      TEXT CHECK (status IS NULL OR status IN ('current', 'late', 'charged_off', 'closed', 'in_collections')),
    days_past_due               INTEGER CHECK (days_past_due IS NULL OR days_past_due >= 0),
    balance_usd                 NUMERIC,
    as_of                       DATE,
    collector_enc               TEXT,
    settlement_offer_usd        NUMERIC,
    settlement_offer_note       TEXT,
    offer_expires               DATE,
    next_deadline               DATE,
    next_deadline_what          TEXT,
    source                      TEXT,
    uploaded_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS debt_account_status_key_idx ON debt_account_status (user_id, lender_key, (coalesce(last4, '')));
CREATE INDEX IF NOT EXISTS debt_account_status_deadline_idx ON debt_account_status (user_id, next_deadline);
