/**
 * BTC-USD candles from Coinbase Exchange's free public API (no key needed).
 *
 *   GET https://api.exchange.coinbase.com/products/BTC-USD/candles
 *       ?granularity=60&start=<ISO>&end=<ISO>
 *
 * Quirks worth knowing:
 *   - At most 300 candles per request, so we walk through time in windows.
 *   - Each candle is an array: [time (unix seconds), low, high, open, close, volume].
 *   - Results come back newest-first; we re-sort them oldest-first.
 *   - Minutes with zero trades are simply missing (rare for BTC-USD).
 *   - Public rate limit is ~10 requests/second per IP; we stay well below it.
 *
 * Alternative: Binance klines (https://api.binance.com/api/v3/klines,
 * 1000 candles per request) works from EU servers but is geo-blocked in the US.
 */
import type { Bar, Timeframe } from "../types";
import { fetchJson, sleep } from "../util";

const API = "https://api.exchange.coinbase.com/products";

/**
 * The oldest BTC-USD daily candle Coinbase serves (the exchange opened in
 * January 2015, but its candle history starts here). The default backfill
 * fetches BTC daily bars from this date, so the Bitcoin Standard calculator
 * can start as early as possible. ~4,000 bars = about 14 requests, once.
 */
export const COINBASE_BTC_DAILY_START = new Date("2015-07-20T00:00:00Z");
const MAX_CANDLES = 300;
const PAUSE_MS = 200; // ~5 requests/second
const GRANULARITY: Record<Timeframe, number> = { "1m": 60, "1d": 86_400 }; // seconds

type CoinbaseCandle = [time: number, low: number, high: number, open: number, close: number, volume: number];

/**
 * Yields BTC bars between `from` and `to`, one page (<= 300 bars) at a time.
 * Using an async generator lets the caller save each page to the DB as it
 * arrives, so an interrupted backfill keeps everything fetched so far.
 */
export function coinbaseBtcBars(timeframe: Timeframe, from: Date, to: Date): AsyncGenerator<Bar[]> {
  return coinbaseCandles(GRANULARITY[timeframe], from, to);
}

/**
 * Hourly BTC candles (granularity 3600): the "Moves with Bitcoin" analysis
 * needs BTC's price at the New York stock close (16:00 ET), which is the close
 * of the hourly candle starting at 15:00 ET (see src/correlation.ts). 5 years
 * are ~44,000 candles, ~147 requests (~40 s), fetched once.
 */
export function coinbaseBtcHourly(from: Date, to: Date): AsyncGenerator<Bar[]> {
  return coinbaseCandles(3600, from, to);
}

/**
 * Daily USD candles of any Coinbase product ("ETH-USD"), for the asset price cache (src/assetPrices.ts). Only the
 * product name and a date range go out: nothing about any user. A product Coinbase doesn't list throws HttpError 404.
 */
export function coinbaseDailyCandles(product: string, ticker: string, from: Date, to: Date): AsyncGenerator<Bar[]> {
  return coinbaseCandles(86_400, from, to, product, ticker);
}

async function* coinbaseCandles(granularity: number, from: Date, to: Date, product = "BTC-USD", ticker = "BTC"): AsyncGenerator<Bar[]> {
  const stepMs = granularity * 1000;
  // Align the start to a candle boundary (e.g. a whole minute).
  let start = Math.floor(from.getTime() / stepMs) * stepMs;

  while (start <= to.getTime()) {
    // `end` is inclusive, so 300 candles span (300 - 1) steps.
    const end = Math.min(start + (MAX_CANDLES - 1) * stepMs, to.getTime());
    const url =
      `${API}/${encodeURIComponent(product)}/candles?granularity=${granularity}` +
      `&start=${new Date(start).toISOString()}&end=${new Date(end).toISOString()}`;

    const candles = await fetchJson<CoinbaseCandle[]>(url);
    const bars: Bar[] = candles
      .map(([time, low, high, open, close, volume]) => ({
        ticker,
        ts: new Date(time * 1000),
        open,
        high,
        low,
        close,
        volume,
      }))
      .sort((a, b) => a.ts.getTime() - b.ts.getTime());

    if (bars.length > 0) yield bars;
    start = end + stepMs;
    await sleep(PAUSE_MS);
  }
}
