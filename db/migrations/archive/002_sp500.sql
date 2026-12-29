-- =============================================================================
-- Migration 002: the S&P 500 universe, sats returns and movers
-- =============================================================================
-- Adds six tables. Safe to run more than once (IF NOT EXISTS everywhere). The
-- same statements are at the bottom of db/init.sql, so fresh installs get them
-- automatically. On an EXISTING database apply this file by hand:
--
--   docker compose exec -T db psql -U satmarket < db/migrations/002_sp500.sql
--
-- Design in one paragraph:
--   * `tickers`          - the stock universe: ticker, company, sector. The
--                          worker seeds it from worker/data/sp500.csv (or
--                          TICKERS_CSV) plus STOCK_TICKERS, on every start.
--   * `ticker_aliases`   - former symbols (SQ -> XYZ, FB -> META) and when each
--                          was in use, so a renamed stock keeps its history.
--   * `grouped_daily_log`- which dates the grouped daily endpoint (one call =
--                          every stock's bar for a day) has been fetched: makes
--                          the 5-year backfill resumable.
--   * `stock_splits`     - splits seen by the worker; after a split it
--                          re-fetches that ticker's (adjusted) history.
--   * `stock_returns`    - precomputed price + sats/USD returns per ticker
--                          (1D, 1W, 1M, YTD, 1Y, 5Y), rewritten by the worker
--                          every refresh. Pages read this one small table.
-- Bars stay in bars_1d / bars_1m (one row per ticker per day / minute).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- tickers
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS tickers (
    ticker            TEXT PRIMARY KEY,           -- Massive's spelling, e.g. 'BRK.B'
    company           TEXT NOT NULL,              -- e.g. 'Berkshire Hathaway'
    sector            TEXT,                       -- GICS sector, e.g. 'Financials' (NULL for extras)
    universe          TEXT NOT NULL CHECK (universe IN ('sp500', 'extra')),
    -- FALSE once a ticker leaves the CSV / STOCK_TICKERS: it's no longer
    -- fetched or listed, but its bars are kept.
    active            BOOLEAN NOT NULL DEFAULT TRUE,
    -- When the worker last asked Massive for this ticker's symbol changes.
    events_checked_at TIMESTAMPTZ,
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- ticker_aliases
-- -----------------------------------------------------------------------------
-- `symbol` was the ticker's FORMER name in Massive's data on [valid_from,
-- valid_to), e.g. XYZ / SQ / 2015-11-18 / 2025-01-21. A row whose symbol is
-- the ticker itself means "the current symbol counts only from valid_from"
-- (after a confirmed rename; before it the symbol may have been another
-- security's). Without such a row the current symbol counts on every date.
-- See worker/src/aliases.ts for the rules.
CREATE TABLE IF NOT EXISTS ticker_aliases (
    ticker     TEXT NOT NULL REFERENCES tickers (ticker) ON DELETE CASCADE,
    symbol     TEXT NOT NULL,
    valid_from DATE,
    valid_to   DATE,
    PRIMARY KEY (ticker, symbol)
);

-- -----------------------------------------------------------------------------
-- grouped_daily_log
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS grouped_daily_log (
    day        DATE PRIMARY KEY,
    results    INT NOT NULL,                      -- symbols in the response (0 = market closed)
    matched    INT NOT NULL,                      -- of which tracked tickers (bars saved)
    final      BOOLEAN NOT NULL,                  -- fetched after that day's after-hours session
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- stock_splits
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS stock_splits (
    id             TEXT PRIMARY KEY,              -- Massive's split id
    ticker         TEXT NOT NULL,
    execution_date DATE NOT NULL,
    split_from     DOUBLE PRECISION NOT NULL,
    split_to       DOUBLE PRECISION NOT NULL,
    refetched_at   TIMESTAMPTZ                    -- NULL until the history was re-fetched
);

-- -----------------------------------------------------------------------------
-- stock_returns
-- -----------------------------------------------------------------------------
-- r_<period>_sats = price_sats now / price_sats at the reference close - 1
-- r_<period>_usd  = the same in dollars (for contrast). NULL = not enough data.
-- See worker/src/returns.ts for the reference dates and edge cases.
CREATE TABLE IF NOT EXISTS stock_returns (
    ticker     TEXT PRIMARY KEY REFERENCES tickers (ticker) ON DELETE CASCADE,
    price_usd  DOUBLE PRECISION NOT NULL,
    price_sats DOUBLE PRECISION NOT NULL,
    btc_usd    DOUBLE PRECISION NOT NULL,
    as_of      TIMESTAMPTZ NOT NULL,              -- time of the stock's latest bar
    last_date  DATE NOT NULL,                     -- its New York trading date
    first_date DATE,                              -- first daily bar we have
    stale      BOOLEAN NOT NULL DEFAULT FALSE,    -- no recent price (delisted, merged, halted)
    r_1d_sats  DOUBLE PRECISION, r_1d_usd  DOUBLE PRECISION,
    r_1w_sats  DOUBLE PRECISION, r_1w_usd  DOUBLE PRECISION,
    r_1m_sats  DOUBLE PRECISION, r_1m_usd  DOUBLE PRECISION,
    r_ytd_sats DOUBLE PRECISION, r_ytd_usd DOUBLE PRECISION,
    r_1y_sats  DOUBLE PRECISION, r_1y_usd  DOUBLE PRECISION,
    r_5y_sats  DOUBLE PRECISION, r_5y_usd  DOUBLE PRECISION,
    since_5y   DATE,                              -- set when 5Y is "since the first bar"
    -- The latest one-day close-to-close move below -40% or above +67% in the
    -- last 5 years. Usually a corporate action that adjusted=true doesn't
    -- cover (spin-offs); returns spanning it are flagged in the UI.
    jump_date  DATE,
    jump_ratio DOUBLE PRECISION,                  -- close / previous close
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- worker_state: small key/value notes (e.g. when splits were last checked)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS worker_state (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
