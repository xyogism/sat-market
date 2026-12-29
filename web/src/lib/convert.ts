/**
 * Dollars -> sats conversion. Pure math, no database access, so it is safe to
 * use in both server code (the /api/convert route) and client components
 * (the SatsConverter card, which recalculates in the browser as you type).
 *
 *   usdToSats(1000, 83_329.79)  -> 1,200,051.03  (1000 / 83,329.79 * 100,000,000)
 *   parseUsd("$1,000")          -> 1000
 */
import { SATS_PER_BTC } from "./format";

/** How far back the converter looks. Used by the SQL in lib/queries.ts. */
export const HORIZONS = [
  { label: "1 year ago", years: 1 },
  { label: "2 years ago", years: 2 },
  { label: "5 years ago", years: 5 },
];

/** BTC/USD at some moment in the past, e.g. the daily close nearest "1 year ago". */
export interface PastBtcPrice {
  label: string;
  /** Timestamp of the daily bar used (midnight UTC), as an ISO string. */
  date: string;
  btcUsd: number;
}

/** Everything the converter needs: the latest BTC price plus a few past ones. */
export interface BtcPrices {
  btcUsd: number;
  /** Time of the latest BTC bar, as an ISO string. */
  asOf: string;
  /** Oldest horizon last. Horizons without data are simply missing. */
  history: PastBtcPrice[];
}

/** How many sats `usd` dollars buy when 1 BTC costs `btcUsd` dollars. */
export function usdToSats(usd: number, btcUsd: number): number {
  return (usd / btcUsd) * SATS_PER_BTC;
}

/**
 * Read a dollar amount typed by a person ("1000", "$1,000", " 2.50 ").
 * Returns null for anything that isn't a positive, finite number.
 */
export function parseUsd(input: string): number | null {
  const cleaned = input.replace(/[$,\s]/g, "");
  if (cleaned === "") return null;
  const usd = Number(cleaned);
  return Number.isFinite(usd) && usd > 0 ? usd : null;
}
