/**
 * Glue for the "conventional advice" benchmark panel (components/BenchmarkPanel.tsx):
 * parses its inputs, builds the monthly amount and the stock series for the
 * calculator's source (estimates or bank data), and puts the benchmark's
 * numbers next to the user's own bitcoin-standard run. Pure, tested in
 * benchmarkRun.test.ts. The maths itself is in benchmark.ts.
 */
import { type BenchmarkResult, compareBenchmarks, contributionDays, createStockLookup, maxDrawdown, monthlyAmount, realizedCagr, type StockPoint, worstPeriod, type WorstPeriod } from "./benchmark";
import { runEstimateModel } from "./calculator";
import { type Day, ymd } from "./days";
import { type ModelRun, type ModelSettings, modelPrices } from "./model";
import type { PriceLookup } from "./prices";
import type { JobSource } from "./labRun";
import { type Growth, scheduledIncome } from "./schedule";
import { parseSettings, type SettingsValues } from "./settings";
import type { TaxSettings } from "./tax";
import { projectionEndDay, type ScenarioKey } from "./projection";

export interface BenchValues {
  /** "percent": a share of income (default 15%); "fixed": a typed monthly amount. */
  mode: "percent" | "fixed";
  /** % of income, e.g. "15". */
  percent: string;
  /** USD a month. */
  fixed: string;
  /** Assumed S&P 500 dividend yield, reinvested, % a year (backtest only). */
  dividendYield: string;
  /** Assumed nominal stock return, % a year (projection only). */
  stockReturn: string;
}

export const DEFAULT_BENCH_VALUES: BenchValues = {
  mode: "percent",
  percent: "15", // RAMSEY_RATE
  fixed: "500",
  dividendYield: "1.5", // DEFAULT_DIVIDEND_YIELD
  stockReturn: "7", // DEFAULT_STOCK_RETURN
};

export interface BenchParsed {
  mode: "percent" | "fixed";
  rate: number;
  fixedUsd: number;
  dividendYield: number;
  stockReturn: number;
}

export type BenchErrors = Partial<Record<keyof BenchValues, string>>;

const num = (s: string) => {
  const t = s.replace(/[$,%\s]/g, "");
  return t === "" ? null : Number.isFinite(Number(t)) ? Number(t) : null;
};

export function parseBench(v: BenchValues): { parsed: BenchParsed | null; errors: BenchErrors } {
  const errors: BenchErrors = {};
  const pct = (key: "percent" | "dividendYield" | "stockReturn", lo: number, hi: number) => {
    const n = num(v[key]);
    if (n === null || n < lo || n > hi) {
      errors[key] = `Enter ${lo} to ${hi}.`;
      return 0;
    }
    return n / 100;
  };
  const rate = pct("percent", 0, 100);
  const dividendYield = pct("dividendYield", 0, 10);
  const stockReturn = pct("stockReturn", -20, 30);
  const fixed = num(v.fixed);
  if (fixed === null || fixed < 0 || fixed > 10_000_000) errors.fixed = "Enter an amount, 0 or more.";
  if (Object.keys(errors).length > 0) return { parsed: null, errors };
  return { parsed: { mode: v.mode, rate, fixedUsd: fixed ?? 0, dividendYield, stockReturn }, errors };
}

/** The calculator's own run as one row: end value, drawdown and worst 12 months of its net worth. */
export interface PlanLine {
  label: string;
  endUsd: number;
  endBtc: number;
  endSats: number;
  maxDrawdown: number;
  worst12: WorstPeriod | null;
  afterTax: boolean;
}

/** Net worth samples (one per month) of a run, after tax when the run is taxed. */
export function planLine(label: string, run: ModelRun, which: "standard" | "dollars" = "standard"): PlanLine | null {
  const series = run.result.series;
  if (series.length === 0) return null;
  const first = series[0].day;
  const last = series[series.length - 1];
  const days = contributionDays(first, last.day);
  if (days[days.length - 1] !== last.day) days.push(last.day);
  const value = (day: Day) => {
    const p = series[day - first];
    if (!p) return NaN;
    return which === "standard" ? (run.taxed ? p.standardAfterTaxUsd : p.standard.netWorthUsd) : p.dollars.netWorthUsd;
  };
  const values = days.map(value).filter(Number.isFinite);
  const end = value(last.day);
  return {
    label,
    endUsd: end,
    endBtc: end / last.btcUsd,
    endSats: (end / last.btcUsd) * 100_000_000,
    maxDrawdown: maxDrawdown(values),
    worst12: worstPeriod(days, days.map(value)),
    afterTax: run.taxed && which === "standard",
  };
}

/** What the benchmark needs to know about the user's income, from the calculator's source. */
export function yearlyIncomeFor(source: JobSource, growth: Growth | null): (year: number) => number {
  const i = source.inputs;
  return (year) => scheduledIncome({ yearlyIncomeUsd: i.yearlyIncomeUsd, incomeByYear: i.incomeByYear, growth: growth ?? undefined }, year);
}

export interface BenchmarkTable {
  startDay: Day;
  endDay: Day;
  /** The monthly amount in the first month, USD. */
  firstMonthlyUsd: number;
  stocks: BenchmarkResult;
  bitcoin: BenchmarkResult;
  /** Why the start was moved (S&P data starts later), if it was. */
  startNote: string | null;
}

/** The tax settings the way runModel builds them (same inputs as the calculator's own run). */
export function taxFor(settings: ModelSettings, baseYear: number): TaxSettings | null {
  const p = settings.projection;
  return settings.tax ? { ...settings.tax, otherIncomeGrowth: p.years > 0 ? p.raise : 0, bracketInflation: p.inflation, baseYear } : null;
}

function amountFn(b: BenchParsed, source: JobSource, growth: Growth | null) {
  return b.mode === "fixed" ? monthlyAmount({ kind: "fixed", usd: b.fixedUsd }) : monthlyAmount({ kind: "percent", rate: b.rate, yearlyIncome: yearlyIncomeFor(source, growth) });
}

/**
 * Stocks vs bitcoin from the switch date to `endDay` on one price lookup:
 * real history (backtest) or history + a projected path.
 */
export function benchmarkTable(args: {
  source: JobSource;
  bench: BenchParsed;
  prices: PriceLookup;
  today: Day;
  endDay: Day;
  sp500: readonly StockPoint[];
  tax: TaxSettings | null;
  growth: Growth | null;
}): BenchmarkTable | null {
  const { source, bench, prices, today, endDay, sp500, tax, growth } = args;
  const stock = createStockLookup(sp500, { dividendYield: bench.dividendYield, realUntil: today, projectedReturn: bench.stockReturn, endDay });
  if (!stock) return null;
  const switchDay = source.inputs.switchDay;
  const startDay = Math.max(switchDay, stock.firstDay, prices.firstDay);
  const monthlyUsd = amountFn(bench, source, growth);
  const c = compareBenchmarks({ startDay, today, endDay, monthlyUsd, btc: prices, stock, tax });
  if (!c.stocks || !c.bitcoin) return null;
  return {
    startDay,
    endDay,
    firstMonthlyUsd: monthlyUsd(startDay),
    stocks: c.stocks,
    bitcoin: c.bitcoin,
    startNote: startDay > switchDay ? "S&P 500 data starts in July 2015, so both start then." : null,
  };
}

export interface ProjectionRow {
  scenario: ScenarioKey;
  label: string;
  cagr: number;
  table: BenchmarkTable;
  plan: PlanLine | null;
}

const SCENARIO_LABELS: Partial<Record<ScenarioKey, string>> = { conservative: "Bear (conservative)", base: "Base", optimistic: "Bull (optimistic)" };

/** The three price paths (conservative / base / optimistic) with the same stock-return assumption. */
export function projectionRows(args: {
  source: JobSource;
  settingsValues: SettingsValues;
  bench: BenchParsed;
  prices: PriceLookup;
  sp500: readonly StockPoint[];
}): ProjectionRow[] {
  const { source, settingsValues, bench, prices, sp500 } = args;
  const out: ProjectionRow[] = [];
  const today = prices.lastDay;
  for (const key of ["conservative", "base", "optimistic"] as const) {
    const { settings } = parseSettings({ ...settingsValues, scenario: key, shock: null, overrides: {} });
    if (!settings || settings.projection.years <= 0) continue;
    const p = settings.projection;
    const endDay = projectionEndDay(today, p.years);
    const path = modelPrices(prices, p);
    const growth: Growth = { baseYear: ymd(today).year, raise: p.raise, inflation: p.inflation };
    const table = benchmarkTable({ source, bench, prices: path, today, endDay, sp500, tax: taxFor(settings, growth.baseYear), growth });
    if (!table) continue;
    const run = runEstimateModel(source.inputs, settings, prices);
    out.push({ scenario: key, label: SCENARIO_LABELS[key] ?? key, cagr: p.cagr, table, plan: run ? planLine("Your plan", run) : null });
  }
  return out;
}

export { realizedCagr };
