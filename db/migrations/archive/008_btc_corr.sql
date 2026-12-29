-- =============================================================================
-- Migration 008: "Moves with Bitcoin" (correlation, beta and sats flatness)
-- =============================================================================
-- Safe to run more than once (IF NOT EXISTS everywhere). The same statements
-- are at the bottom of db/init.sql, so fresh installs get them automatically,
-- and the worker applies them on its own on an existing database
-- (ensureBtcCorrSchema in worker/src/db.ts). To apply by hand (a second):
--
--   docker compose exec -T db psql -U satmarket < db/migrations/008_btc_corr.sql
--
-- What it adds:
--   * `btc_ny_close`: BTC/USD at each weekday's New York closing bell (16:00
--     ET, 13:00 on early-close days), from Coinbase's hourly candles: the
--     moment a stock's daily close is struck. ~1,300 rows for 5 years.
--   * `stock_btc_stats`: per ticker and window (30d, 90d, 1y daily returns;
--     3y, 5y weekly), the correlation and beta of its USD returns to BTC's,
--     its volatility in sats, return in sats and a 0-100 "moves with
--     bitcoin" score. Rewritten by the worker once a day after the close
--     (worker/src/correlation.ts; the math is in worker/src/btcCorr.ts).
-- =============================================================================

CREATE TABLE IF NOT EXISTS btc_ny_close (
    day   DATE PRIMARY KEY,                     -- New York trading date
    ts    TIMESTAMPTZ NOT NULL,                 -- the closing bell (UTC)
    close DOUBLE PRECISION NOT NULL             -- BTC/USD then (hourly candle close)
);

CREATE TABLE IF NOT EXISTS stock_btc_stats (
    ticker      TEXT NOT NULL REFERENCES tickers (ticker) ON DELETE CASCADE,
    win         TEXT NOT NULL CHECK (win IN ('30d', '90d', '1y', '3y', '5y')),
    freq        TEXT NOT NULL CHECK (freq IN ('daily', 'weekly')),
    n           INTEGER NOT NULL,               -- returns used
    coverage    DOUBLE PRECISION NOT NULL,      -- share of the market's returns in the window
    start_date  DATE NOT NULL,                  -- base close
    end_date    DATE NOT NULL,                  -- last close
    corr        DOUBLE PRECISION NOT NULL,      -- Pearson correlation of USD log returns with BTC's
    beta        DOUBLE PRECISION NOT NULL,      -- cov / var(BTC)
    r2          DOUBLE PRECISION NOT NULL,
    usd_vol     DOUBLE PRECISION NOT NULL,      -- annualized volatilities
    btc_vol     DOUBLE PRECISION NOT NULL,
    sats_vol    DOUBLE PRECISION NOT NULL,      -- of the price in sats (= tracking error vs BTC)
    resid_vol   DOUBLE PRECISION NOT NULL,      -- after removing beta x BTC
    flatness    DOUBLE PRECISION NOT NULL,      -- 1 - sats_vol / btc_vol
    sats_return DOUBLE PRECISION NOT NULL,      -- over the window, ratios (0.05 = +5%)
    usd_return  DOUBLE PRECISION NOT NULL,
    btc_return  DOUBLE PRECISION NOT NULL,
    score       DOUBLE PRECISION NOT NULL,      -- 0-100 "moves with bitcoin"
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (win, ticker)
);
CREATE INDEX IF NOT EXISTS stock_btc_stats_ticker_idx ON stock_btc_stats (ticker);
