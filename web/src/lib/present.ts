/**
 * Pure helpers for /present (lecture mode): everything the slides compute
 * from the database's rows. No React, no DB; tested in present.test.ts.
 * Rule of the page: a number is either computed here from real rows or
 * replaced by a placeholder, never made up.
 */
import { SATS_PER_BTC } from "./format";

/** The eight "same things, two measuring sticks" items, in slide order. */
export const PRESENT_ITEMS = [
  { slug: "median-home", label: "A median new home" },
  { slug: "college-tuition", label: "A year of public college tuition" },
  { slug: "rent", label: "A month of rent" },
  { slug: "min-wage-hour", label: "An hour of minimum-wage work" },
  { slug: "big-mac", label: "A Big Mac" },
  { slug: "netflix", label: "Netflix, per month" },
  { slug: "textbooks", label: "College textbooks ($100 of 2021 prices)" },
  { slug: "coffee", label: "A pound of ground coffee" },
] as const;

/** How many sats one dollar buys at `btcUsd` (null for a nonsense price). */
export function satsPerDollar(btcUsd: number): number | null {
  return Number.isFinite(btcUsd) && btcUsd > 0 ? SATS_PER_BTC / btcUsd : null;
}

/** Dollars one sat is worth at `btcUsd`. */
export function usdPerSat(btcUsd: number): number | null {
  return Number.isFinite(btcUsd) && btcUsd > 0 ? btcUsd / SATS_PER_BTC : null;
}

/** "$0.00081" style price of one sat: enough digits to be non-zero. */
export function formatSatUsd(usd: number): string {
  if (usd >= 0.01) return `$${usd.toFixed(3)}`;
  return `$${usd.toPrecision(2)}`;
}

/**
 * Is the newest BTC close believable? A BTC price that is far away from the
 * median of the last few closes (the Grayscale ETF with ticker BTC once
 * overwrote the daily bars with a ~$36 price) is rejected so a lecture never
 * shows it. Returns the reason, or null if fine.
 */
export function btcAnomaly(closes: readonly [number, number][]): string | null {
  if (closes.length === 0) return "no bitcoin prices";
  const last = closes[closes.length - 1][1];
  if (!Number.isFinite(last) || last <= 0) return "newest bitcoin close is not a positive number";
  const prev = closes.slice(-8, -1).map((c) => c[1]).filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b);
  if (prev.length >= 3) {
    const median = prev[Math.floor(prev.length / 2)];
    if (last / median > 2 || last / median < 0.5) return `newest close ${last} is far from the recent median ${median}`;
  }
  return null;
}

/**
 * A price change between two consecutive daily closes that no real market
 * produced: more than `factor`x up or down in a day (default 2.5x; bitcoin's
 * worst real day, 2020-03-12, was 0.61x, its best about 1.3x).
 */
export function closeJumps(closes: readonly [number, number][], factor = 2.5): { day: number; ratio: number }[] {
  const out: { day: number; ratio: number }[] = [];
  for (let i = 1; i < closes.length; i++) {
    const ratio = closes[i][1] / closes[i - 1][1];
    if (!(ratio > 0) || ratio > factor || ratio < 1 / factor) out.push({ day: closes[i][0], ratio });
  }
  return out;
}

export interface Drawdown {
  /** Day of the high before the fall, the lowest close after it, and the fall as a negative fraction. */
  peakDay: number;
  troughDay: number;
  peakUsd: number;
  troughUsd: number;
  drop: number;
  /** Day the old high was beaten again; null = not yet (the fall is still on). */
  recoveredDay: number | null;
}

/**
 * Peak-to-trough falls of the daily closes: between two consecutive all-time
 * highs, the deepest fall; kept when it is at least `minDrop` (0.3 = -30%).
 * Deepest first.
 */
export function drawdowns(closes: readonly [number, number][], minDrop = 0.3): Drawdown[] {
  const out: Drawdown[] = [];
  let peak = 0;
  let peakDay = 0;
  let trough = Infinity;
  let troughDay = 0;
  const flush = (recoveredDay: number | null) => {
    if (peak > 0 && trough < peak && 1 - trough / peak >= minDrop) {
      out.push({ peakDay, troughDay, peakUsd: peak, troughUsd: trough, drop: trough / peak - 1, recoveredDay });
    }
  };
  for (const [day, close] of closes) {
    if (!(close > 0)) continue;
    if (close > peak) {
      flush(peak > 0 ? day : null);
      peak = close;
      peakDay = day;
      trough = Infinity;
    } else if (close < trough) {
      trough = close;
      troughDay = day;
    }
  }
  flush(null);
  return out.sort((a, b) => a.drop - b.drop);
}

/** Share of `n` in `total` as a whole-number percent string; "–" without data. */
export const shareLabel = (n: number, total: number): string => (total > 0 ? `${Math.round((n / total) * 100)}%` : "–");
