import { describe, expect, it } from "vitest";
import { addMonthsClamped, dayFromIso } from "./days";
import { benchmarkTable, DEFAULT_BENCH_VALUES, parseBench, planLine, projectionRows, taxFor, yearlyIncomeFor } from "./benchmarkRun";
import { DEFAULT_DIVIDEND_YIELD, DEFAULT_STOCK_RETURN, RAMSEY_RATE, type StockPoint } from "./benchmark";
import { runEstimateModel } from "./calculator";
import type { JobSource } from "./labRun";
import { historyOnly } from "./model";
import { createPriceLookup } from "./prices";
import { DEFAULT_SETTINGS_VALUES, parseSettings } from "./settings";
import type { DailyClose } from "./types";

const d = (iso: string) => dayFromIso(iso)!;

/** Bitcoin: 4 years of days, price doubling each year then halving (a synthetic boom and bust). */
function closes(from: string, to: string): DailyClose[] {
  const out: DailyClose[] = [];
  for (let day = d(from); day <= d(to); day++) {
    const t = (day - d(from)) / 365;
    out.push([day, 10_000 * 2 ** (t < 2 ? t : 4 - t)]);
  }
  return out;
}
const prices = createPriceLookup(closes("2018-01-01", "2022-01-01"));
const sp500: StockPoint[] = Array.from({ length: 49 }, (_, i) => [addMonthsClamped(d("2018-01-01"), i), 2500 * 1.01 ** i]);

const source: JobSource = {
  kind: "estimates",
  inputs: { switchDay: d("2018-01-01"), frequency: "monthly", yearlyIncomeUsd: 60_000, monthlyExpensesUsd: 3000, startCashUsd: 0, cashBufferUsd: 0, startBtc: 0, startBtcCostPerBtc: null },
};

describe("parseBench", () => {
  it("accepts the defaults (15% of income, 1.5% dividends, 7% stocks)", () => {
    const { parsed, errors } = parseBench(DEFAULT_BENCH_VALUES);
    expect(errors).toEqual({});
    expect(parsed).toMatchObject({ mode: "percent", rate: RAMSEY_RATE, dividendYield: DEFAULT_DIVIDEND_YIELD, stockReturn: DEFAULT_STOCK_RETURN });
    expect(DEFAULT_BENCH_VALUES.percent).toBe("15");
  });
  it("flags bad numbers", () => {
    const { parsed, errors } = parseBench({ ...DEFAULT_BENCH_VALUES, percent: "150", fixed: "abc", stockReturn: "" });
    expect(parsed).toBeNull();
    expect(Object.keys(errors).sort()).toEqual(["fixed", "percent", "stockReturn"]);
  });
});

describe("yearlyIncomeFor", () => {
  it("follows per-year income and the projection's raise", () => {
    const s: JobSource = { kind: "estimates", inputs: { ...(source.inputs as object), yearlyIncomeUsd: 60_000, incomeByYear: { 2019: 90_000 } } as never };
    const f = yearlyIncomeFor(s, { baseYear: 2021, raise: 0.1, inflation: 0.03 });
    expect(f(2018)).toBe(60_000);
    expect(f(2019)).toBe(90_000);
    expect(f(2023)).toBeCloseTo(60_000 * 1.1 ** 2, 6);
  });
});

describe("benchmarkTable (backtest)", () => {
  const { parsed } = parseBench(DEFAULT_BENCH_VALUES);
  it("invests 15% of monthly income into both assets on the same days", () => {
    const t = benchmarkTable({ source, bench: parsed!, prices, today: prices.lastDay, endDay: prices.lastDay, sp500, tax: null, growth: null })!;
    expect(t.firstMonthlyUsd).toBeCloseTo(750, 9); // 15% of $60,000 / 12
    expect(t.stocks.contributions).toBe(t.bitcoin.contributions);
    expect(t.stocks.contributedUsd).toBeCloseTo(t.bitcoin.contributedUsd, 6);
    expect(t.stocks.contributedUsd).toBeCloseTo(t.stocks.contributions * 750, 6);
    expect(t.bitcoin.maxDrawdown).toBeLessThan(t.stocks.maxDrawdown); // the synthetic bust is deeper than +1%/month stocks
    expect(t.stocks.maxDrawdown).toBe(0);
    expect(t.startNote).toBeNull();
  });
  it("starts both at the S&P data when the switch is earlier, and says so", () => {
    const early = createPriceLookup(closes("2017-01-01", "2022-01-01"));
    const s2: JobSource = { kind: "estimates", inputs: { ...(source.inputs as object), switchDay: d("2017-03-01") } as never };
    const t = benchmarkTable({ source: s2, bench: parseBench(DEFAULT_BENCH_VALUES).parsed!, prices: early, today: early.lastDay, endDay: early.lastDay, sp500, tax: null, growth: null })!;
    expect(t.startDay).toBe(d("2018-01-01"));
    expect(t.startNote).toMatch(/S&P 500 data starts/);
  });
  it("a typed amount overrides the percentage", () => {
    const b = parseBench({ ...DEFAULT_BENCH_VALUES, mode: "fixed", fixed: "200" }).parsed!;
    const t = benchmarkTable({ source, bench: b, prices, today: prices.lastDay, endDay: prices.lastDay, sp500, tax: null, growth: null })!;
    expect(t.firstMonthlyUsd).toBe(200);
  });
  it("taxes use the calculator's settings", () => {
    const { settings } = parseSettings(DEFAULT_SETTINGS_VALUES);
    const tax = taxFor(historyOnly(settings!), 2022);
    const t = benchmarkTable({ source, bench: parsed!, prices, today: prices.lastDay, endDay: prices.lastDay, sp500, tax, growth: null })!;
    expect(t.bitcoin.taxUsd).not.toBeNull();
    expect(t.bitcoin.afterTaxUsd!).toBeCloseTo(t.bitcoin.endValueUsd - t.bitcoin.taxUsd!, 6); // (a net loss gives a small negative tax: the $3,000 offset)
  });
});

describe("planLine", () => {
  it("summarizes the calculator's own run", () => {
    const { settings } = parseSettings(DEFAULT_SETTINGS_VALUES);
    const run = runEstimateModel(source.inputs as never, historyOnly(settings!), prices);
    const line = planLine("Your plan", run)!;
    expect(line.endUsd).toBeCloseTo(run.taxed ? run.result.summary.afterTaxNetWorthUsd : run.result.summary.standard.netWorthUsd, 3);
    expect(line.maxDrawdown).toBeLessThanOrEqual(0);
    const dollars = planLine("Dollars", run, "dollars")!;
    expect(dollars.endUsd).toBeCloseTo(run.result.summary.dollars.netWorthUsd, 6);
  });
});

describe("projectionRows", () => {
  it("one row per scenario, same stock result, bitcoin ordered bear < base < bull", () => {
    const rows = projectionRows({ source, settingsValues: { ...DEFAULT_SETTINGS_VALUES, horizon: "5" }, bench: parseBench(DEFAULT_BENCH_VALUES).parsed!, prices, sp500 });
    expect(rows.map((r) => r.scenario)).toEqual(["conservative", "base", "optimistic"]);
    const [bear, base, bull] = rows;
    expect(bear.table.stocks.endValueUsd).toBeCloseTo(base.table.stocks.endValueUsd, 6);
    expect(bear.table.bitcoin.endValueUsd).toBeLessThan(base.table.bitcoin.endValueUsd);
    expect(base.table.bitcoin.endValueUsd).toBeLessThan(bull.table.bitcoin.endValueUsd);
    expect(bear.plan!.endUsd).toBeLessThan(bull.plan!.endUsd);
    // contributions continue through the projection
    expect(bear.table.bitcoin.contributions).toBeGreaterThan(48);
  });
  it("stocks grow at the assumed return after today", () => {
    const b = parseBench({ ...DEFAULT_BENCH_VALUES, stockReturn: "0", mode: "fixed", fixed: "100", dividendYield: "0" }).parsed!;
    const rows = projectionRows({ source, settingsValues: { ...DEFAULT_SETTINGS_VALUES, horizon: "2" }, bench: b, prices, sp500 });
    const flatTail = rows[0].table.stocks;
    // 0% return after today: the value just stops growing, contributions keep adding at the last price
    expect(flatTail.endValueUsd).toBeGreaterThan(flatTail.contributedUsd * 0.5);
  });
  it("nothing when the projection is off", () => {
    expect(projectionRows({ source, settingsValues: { ...DEFAULT_SETTINGS_VALUES, horizon: "0" }, bench: parseBench(DEFAULT_BENCH_VALUES).parsed!, prices, sp500 })).toEqual([]);
  });
});
