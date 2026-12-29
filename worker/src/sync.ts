/**
 * The core of the worker: "make sure the DB has BTC bars between FROM and
 * now" (Coinbase). Used both by the one-off backfill and the refresh loop.
 *
 * It is RESUMABLE: before fetching, we look at what's already stored and only
 * fetch the missing edges:
 *
 *     requested:  from |==========================================| now
 *     stored:                    first |===============| last
 *     fetched:    from |=========|                     |==========| now
 *                  (older history)                      (new bars)
 *
 * We re-fetch starting AT `last` (not after it) because the newest stored bar
 * may have been incomplete when we saved it (e.g. today's daily bar).
 * Upserts make the overlap harmless.
 */
import { ensureAsset, getStoredRange, upsertBars } from "./db";
import { coinbaseBtcBars } from "./sources/coinbase";
import type { Bar, Timeframe } from "./types";

export interface SyncOptions {
  /** Ignore what's stored and re-fetch the whole range. */
  full?: boolean;
  /** Only fetch new bars after the newest stored one; never reach back to `from`. */
  forwardOnly?: boolean;
  /** Don't log every saved page (bulk jobs log their own progress). */
  quiet?: boolean;
}

/** The data source: only BTC is tracked (stocks were dropped with the bitcoin-standard split). */
function source(ticker: string, timeframe: Timeframe, from: Date, to: Date): AsyncGenerator<Bar[]> {
  if (ticker !== "BTC") throw new Error(`only BTC is tracked, not ${ticker}`);
  return coinbaseBtcBars(timeframe, from, to);
}

export async function syncTicker(
  ticker: string,
  timeframe: Timeframe,
  from: Date,
  opts: SyncOptions = {},
): Promise<number> {
  const now = new Date();
  await ensureAsset(ticker, ticker, "crypto");

  // Work out which time ranges are missing.
  const stored = opts.full ? null : await getStoredRange(timeframe, ticker);
  const ranges: [Date, Date][] = [];
  if (!stored) {
    ranges.push([from, now]);
  } else {
    if (!opts.forwardOnly && from < stored.first) ranges.push([from, stored.first]);
    ranges.push([stored.last > from ? stored.last : from, now]);
  }

  // Fetch each range page by page, saving as we go.
  let total = 0;
  for (const [a, b] of ranges) {
    for await (const page of source(ticker, timeframe, a, b)) {
      total += await upsertBars(timeframe, page);
      if (!opts.forwardOnly && !opts.quiet) {
        console.log(`  ${ticker} ${timeframe}: saved ${total} bars (up to ${page[page.length - 1].ts.toISOString().slice(0, 16)}Z)`);
      }
    }
  }
  return total;
}
