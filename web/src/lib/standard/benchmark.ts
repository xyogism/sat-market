/**
 * "Conventional advice" benchmark for the Bitcoin Standard calculator.
 *
 * The same dollars saved every month (for example 15% of income, the share
 * Dave Ramsey's "Baby Step 4" suggests investing for retirement; or any amount
 * you type) go into either
 *   - a diversified U.S. stock index fund (the S&P 500), or
 *   - bitcoin,
 * on the same day of every month from the switch date, and are held. Pure
 * functions (no React, no DB), tested in benchmark.test.ts.
 *
 * Assumptions, all shown in the UI:
 *   - Stocks: the S&P 500 *price* index (FRED, one value per month; the month's
 *     value is used for every day of that month), plus an assumed dividend
 *     yield that is reinvested (a total-return approximation). Real index
 *     funds (SPY, VOO) also charge ~0.03-0.09% a year; not modeled.
 *   - Bitcoin: each day's close, like the rest of the calculator.
 *   - Contributions are bought in full at that day's price; no fees or slippage.
 *   - Drawdowns and "worst 12 months" use one sample per month (the
 *     contribution day), so they understate intra-month swings (bitcoin's
 *     daily-close drawdowns are larger).
 *   - Taxes: nothing is sold along the way. "After tax" is the tax if
 *     everything were sold on the last day, with the calculator's capital gains
 *     model (lib/standard/tax.ts: short-term lots held <= 365 days at ordinary
 *     rates, long-term at 0/15/20%, NIIT, state). Taxes on stock dividends are
 *     not modeled.
 *   - Projection: the stock fund grows at an assumed nominal rate (default 7%,
 *     total return); bitcoin follows the chosen scenario path.
 */
import { addMonthsClamped, type Day, ymd } from "./days";
import type { PriceLookup } from "./prices";
import { computeYearTax, type TaxSettings } from "./tax";

/** One value of the monthly S&P 500 index: [first day of the month, index level]. */
export type StockPoint = [day: Day, level: number];

const DAYS_PER_YEAR = 365.25;

/** The Dave Ramsey guideline: invest 15% of household income for retirement. */
export const RAMSEY_RATE = 0.15;
export const DEFAULT_STOCK_RETURN = 0.07;
/** Long-run S&P 500 dividend yield is roughly 1.3-2%; an assumption, shown and editable. */
export const DEFAULT_DIVIDEND_YIELD = 0.015;

export interface StockLookup {
  firstDay: Day;
  /** Last day with real data (the newest month's first day, or later when projected). */
  lastRealDay: Day;
  lastDay: Day;
  /** Total-return index level on `day` (arbitrary units, only ratios matter). */
  levelOn(day: Day): number;
}

/**
 * The S&P 500 as a lookup: the month's value for each day of that month, times
 * the reinvested dividends since the first day (yield per year, compounding
 * daily). `realUntil` is the last day of real data (today): after it, the
 * index grows at `projectedReturn` (nominal total return per year) up to `endDay`.
 */
export function createStockLookup(
  points: readonly StockPoint[],
  opts: { dividendYield: number; realUntil: Day; projectedReturn?: number; endDay?: Day },
): StockLookup | null {
  const sorted = points.filter(([, v]) => Number.isFinite(v) && v > 0).sort((a, b) => a[0] - b[0]);
  if (sorted.length === 0) return null;
  const firstDay = sorted[0][0];
  const y = Math.max(opts.dividendYield, 0);
  const tr = (day: Day, level: number) => level * (1 + y) ** ((day - firstDay) / DAYS_PER_YEAR);
  const realLast = Math.max(opts.realUntil, firstDay);
  const step = (day: Day) => {
    // last point at or before `day` (binary search)
    let lo = 0;
    let hi = sorted.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (sorted[mid][0] <= day) lo = mid;
      else hi = mid - 1;
    }
    return sorted[lo][1];
  };
  const atToday = tr(realLast, step(realLast));
  const g = opts.projectedReturn ?? DEFAULT_STOCK_RETURN;
  return {
    firstDay,
    lastRealDay: realLast,
    lastDay: Math.max(opts.endDay ?? realLast, realLast),
    levelOn(day) {
      if (day <= realLast) return tr(Math.max(day, firstDay), step(day));
      return atToday * (1 + g) ** ((day - realLast) / DAYS_PER_YEAR);
    },
  };
}

export interface BenchmarkInputs {
  startDay: Day;
  /** Last day of real prices (today). */
  today: Day;
  /** Last simulated day: today for the backtest, the projection's end for projections. */
  endDay: Day;
  /** USD saved on a contribution day (a function so "15% of income" can follow raises). */
  monthlyUsd: (day: Day) => number;
  /** Bitcoin's closes (with the projected path appended for projections). */
  btc: PriceLookup;
  stock: StockLookup;
  /** Capital gains settings for the "if sold on the last day" tax; null = pre-tax only. */
  tax: TaxSettings | null;
}

export type BenchmarkAsset = "stocks" | "bitcoin";

export interface WorstPeriod {
  /** Price change over the 12 months, as a fraction (-0.73). */
  change: number;
  from: Day;
  to: Day;
}

export interface BenchmarkPoint {
  day: Day;
  contributedUsd: number;
  valueUsd: number;
}

export interface BenchmarkResult {
  asset: BenchmarkAsset;
  contributions: number;
  contributedUsd: number;
  /** Units: BTC for bitcoin, "index units" for stocks. */
  units: number;
  endValueUsd: number;
  /** The end value in BTC (at the last day's BTC price): equals `units` for bitcoin. */
  endValueBtc: number;
  endValueSats: number;
  gainUsd: number;
  /** Tax if everything were sold on the last day (null without tax settings). */
  taxUsd: number | null;
  afterTaxUsd: number | null;
  /** Deepest fall of the portfolio's value from its previous peak (negative fraction, 0 = never fell). */
  maxDrawdown: number;
  /** The worst 12-month change of the asset's price (null with less than 13 months). */
  worst12: WorstPeriod | null;
  /** Portfolio value over time, one point per contribution day (plus the last day). */
  points: BenchmarkPoint[];
}

/** The days money goes in: the switch date's day of the month, every month, up to endDay. */
export function contributionDays(startDay: Day, endDay: Day): Day[] {
  const days: Day[] = [];
  for (let i = 0; ; i++) {
    const d = addMonthsClamped(startDay, i);
    if (d > endDay) break;
    days.push(d);
  }
  return days;
}

/** Deepest fall from a previous peak, as a negative fraction (0 if the series never falls). */
export function maxDrawdown(values: readonly number[]): number {
  let peak = 0;
  let worst = 0;
  for (const v of values) {
    if (v > peak) peak = v;
    else if (peak > 0) worst = Math.min(worst, v / peak - 1);
  }
  return worst;
}

/** Worst change over `lag` samples (12 months for monthly samples); null when the series is too short. */
export function worstPeriod(days: readonly Day[], prices: readonly number[], lag = 12): WorstPeriod | null {
  let best: WorstPeriod | null = null;
  for (let i = 0; i + lag < prices.length; i++) {
    if (!(prices[i] > 0)) continue;
    const change = prices[i + lag] / prices[i] - 1;
    if (best === null || change < best.change) best = { change, from: days[i], to: days[i + lag] };
  }
  return best;
}

/** Tax on selling every lot on `endDay`: short-term lots held <= 365 days, the rest long term. */
export function liquidationTax(
  lots: readonly { day: Day; costUsd: number; valueUsd: number }[],
  endDay: Day,
  tax: TaxSettings,
): number {
  let shortUsd = 0;
  let longUsd = 0;
  for (const l of lots) {
    const gain = l.valueUsd - l.costUsd;
    if (endDay - l.day > 365) longUsd += gain;
    else shortUsd += gain;
  }
  return computeYearTax(ymd(endDay).year, { shortUsd, longUsd }, { shortUsd: 0, longUsd: 0 }, tax).taxUsd;
}

/** DCA one asset: buy `monthlyUsd(day)` of it on every contribution day and hold. */
export function dca(asset: BenchmarkAsset, inp: BenchmarkInputs): BenchmarkResult | null {
  const priceOf = (day: Day) => (asset === "bitcoin" ? inp.btc.closeOn(day) : inp.stock.levelOn(day));
  const days = contributionDays(inp.startDay, inp.endDay).filter((d) => d >= inp.btc.firstDay && d >= inp.stock.firstDay);
  if (days.length === 0) return null;
  const daySet = new Set(days);
  // Sample the last day too, so "today" is on the curve.
  const sampleDays = days[days.length - 1] === inp.endDay ? days : [...days, inp.endDay];

  let units = 0;
  let contributed = 0;
  let contributions = 0;
  const lots: { day: Day; costUsd: number; valueUsd: number; units: number }[] = [];
  const points: BenchmarkPoint[] = [];
  const values: number[] = [];
  const prices: number[] = [];
  for (const day of sampleDays) {
    const price = priceOf(day);
    if (daySet.has(day)) {
      const usd = Math.max(inp.monthlyUsd(day), 0);
      if (usd > 0 && price > 0) {
        units += usd / price;
        contributed += usd;
        contributions++;
        lots.push({ day, costUsd: usd, valueUsd: 0, units: usd / price });
      }
    }
    const value = units * price;
    values.push(value);
    prices.push(price);
    points.push({ day, contributedUsd: contributed, valueUsd: value });
  }
  if (contributions === 0) return null;

  const endPrice = priceOf(inp.endDay);
  const endValueUsd = units * endPrice;
  const btcEnd = inp.btc.closeOn(inp.endDay);
  let taxUsd: number | null = null;
  if (inp.tax) {
    taxUsd = liquidationTax(
      lots.map((l) => ({ day: l.day, costUsd: l.costUsd, valueUsd: l.units * endPrice })),
      inp.endDay,
      inp.tax,
    );
  }
  return {
    asset,
    contributions,
    contributedUsd: contributed,
    units,
    endValueUsd,
    endValueBtc: endValueUsd / btcEnd,
    endValueSats: (endValueUsd / btcEnd) * 100_000_000,
    gainUsd: endValueUsd - contributed,
    taxUsd,
    afterTaxUsd: taxUsd === null ? null : endValueUsd - taxUsd,
    maxDrawdown: maxDrawdown(values),
    worst12: worstPeriod(sampleDays, prices),
    points,
  };
}

export interface BenchmarkComparison {
  stocks: BenchmarkResult | null;
  bitcoin: BenchmarkResult | null;
}

export function compareBenchmarks(inp: BenchmarkInputs): BenchmarkComparison {
  return { stocks: dca("stocks", inp), bitcoin: dca("bitcoin", inp) };
}

/**
 * Realized compound annual growth of the index over the data (price only, or
 * with the assumed dividend yield added), for reference next to the
 * projection's assumption. null with less than a year of data.
 */
export function realizedCagr(points: readonly StockPoint[], dividendYield = 0): { cagr: number; from: Day; to: Day } | null {
  const sorted = points.filter(([, v]) => Number.isFinite(v) && v > 0).sort((a, b) => a[0] - b[0]);
  if (sorted.length < 13) return null;
  const [d0, v0] = sorted[0];
  const [d1, v1] = sorted[sorted.length - 1];
  const years = (d1 - d0) / DAYS_PER_YEAR;
  if (years < 1) return null;
  return { cagr: (v1 / v0) ** (1 / years) * (1 + Math.max(dividendYield, 0)) - 1, from: d0, to: d1 };
}

/**
 * The monthly amount to invest: `rate` of that day's income (after-tax income,
 * as entered in the calculator), or a typed amount.
 */
export function monthlyAmount(
  mode: { kind: "percent"; rate: number; yearlyIncome: (year: number) => number } | { kind: "fixed"; usd: number },
): (day: Day) => number {
  if (mode.kind === "fixed") return () => mode.usd;
  return (day) => (mode.rate * mode.yearlyIncome(ymd(day).year)) / 12;
}
