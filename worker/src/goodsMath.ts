/**
 * Pure helpers behind src/goods.ts (no database, no network), unit-tested in
 * goodsMath.test.ts. Months are "YYYY-MM-01" strings, which sort as text.
 */
import type { MonthlyValue } from "./sources/bls";
import type { DatedValue } from "./sources/fred";

/** "2024-02-17" -> "2024-02-01" */
export const monthOf = (date: string) => `${date.slice(0, 7)}-01`;

/** `month` plus `n` months. */
export function addMonths(month: string, n: number): string {
  const d = new Date(`${month.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
}

/** Every month from `first` to `last`, inclusive. */
export function monthRange(first: string, last: string): string[] {
  const out: string[] = [];
  for (let m = monthOf(first); m <= last; m = addMonths(m, 1)) out.push(m);
  return out;
}

/**
 * Turn dated observations of a quarterly / half-yearly / yearly series (or a
 * survey like the Big Mac index) into one value per month: each observation
 * holds from its month until the month before the next one. The newest holds
 * for `periodMonths` months (its own period), or until `until` if
 * `holdLatest` (a survey price stays current until the next survey). Months
 * before `from` and after `until` are dropped.
 */
export function holdSteps(
  obs: DatedValue[],
  periodMonths: number,
  opts: { from: string; until: string; holdLatest?: boolean },
): MonthlyValue[] {
  const sorted = [...obs].sort((a, b) => a.date.localeCompare(b.date));
  const out: MonthlyValue[] = [];
  for (const [i, o] of sorted.entries()) {
    const start = monthOf(o.date);
    const next = sorted[i + 1];
    const end = next
      ? addMonths(monthOf(next.date), -1)
      : opts.holdLatest
        ? opts.until
        : addMonths(start, periodMonths - 1);
    for (const month of monthRange(start, end < opts.until ? end : opts.until)) {
      if (month >= opts.from) out.push({ month, value: o.value });
    }
  }
  return out;
}

/**
 * Extend `main` back in time with `older`, a related series rescaled so both
 * agree at the first month of `main` (the classic CPI "link"). Returns the
 * older months (scaled) followed by `main`. Without an overlap month, `main`
 * is returned unchanged.
 */
export function splice(main: MonthlyValue[], older: MonthlyValue[]): MonthlyValue[] {
  if (main.length === 0) return main;
  const first = main[0];
  const link = older.find((o) => o.month === first.month);
  if (!link || link.value === 0) return main;
  const ratio = first.value / link.value;
  const before = older.filter((o) => o.month < first.month).map((o) => ({ month: o.month, value: round(o.value * ratio, 3) }));
  return [...before, ...main];
}

/** Monthly payment of a fixed-rate loan: principal × r / (1 - (1 + r)^-n), r = monthly rate. */
export function loanPayment(principal: number, annualRatePct: number, years: number): number {
  const n = years * 12;
  const r = annualRatePct / 100 / 12;
  if (r === 0) return principal / n;
  return (principal * r) / (1 - (1 + r) ** -n);
}

/**
 * A weighted sum of items per month: Σ quantity × price. Only months where
 * EVERY component has a value are returned (a missing component would make
 * the total jump).
 */
export function weightedSum(prices: Map<string, Map<string, number>>, weights: Record<string, number>): MonthlyValue[] {
  const slugs = Object.keys(weights);
  const months = [...(prices.get(slugs[0]) ?? new Map<string, number>()).keys()].sort();
  const out: MonthlyValue[] = [];
  for (const month of months) {
    let total = 0;
    let complete = true;
    for (const slug of slugs) {
      const v = prices.get(slug)?.get(month);
      if (v === undefined) {
        complete = false;
        break;
      }
      total += weights[slug] * v;
    }
    if (complete) out.push({ month, value: round(total, 2) });
  }
  return out;
}

export const round = (x: number, digits: number) => Math.round(x * 10 ** digits) / 10 ** digits;

export type FetchPlan = "full" | "recent" | null;

/**
 * Whether a provider should be fetched now, and how much:
 *   - "full": the whole history since FIRST_MONTH. When forced, or when the
 *     stored coverage marker doesn't match what we want (a fresh database,
 *     an older install that only fetched since 2020, or a new series in the
 *     catalog). This is what makes existing databases heal themselves.
 *   - "recent": just the last couple of years (picks up new months and
 *     revisions) once the last success is older than `minHours`.
 *   - null: nothing to do, or an attempt failed less than `retryHours` ago
 *     (so a source that's down, or a used-up daily quota, isn't hammered).
 */
export function planFetch(o: {
  force: boolean;
  coverage: string | null;
  wanted: string;
  lastSuccess: Date | null;
  lastAttempt: Date | null;
  now: Date;
  minHours: number;
  retryHours: number;
}): FetchPlan {
  if (o.force) return "full";
  const hoursSince = (d: Date | null) => (d ? (o.now.getTime() - d.getTime()) / 3_600_000 : Infinity);
  const failedRecently = o.lastAttempt && (!o.lastSuccess || o.lastAttempt > o.lastSuccess) && hoursSince(o.lastAttempt) < o.retryHours;
  if (failedRecently) return null;
  if (o.coverage !== o.wanted) return "full";
  if (hoursSince(o.lastSuccess) >= o.minHours) return "recent";
  return null;
}
