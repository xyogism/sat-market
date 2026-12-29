import { describe, expect, it } from "vitest";
import {
  compareBenchmarks,
  contributionDays,
  createStockLookup,
  dca,
  liquidationTax,
  maxDrawdown,
  monthlyAmount,
  realizedCagr,
  type BenchmarkInputs,
  type StockPoint,
  worstPeriod,
} from "./benchmark";
import { addMonthsClamped, dayFromIso, dayFromYmd } from "./days";
import { createPriceLookup } from "./prices";
import type { TaxSettings } from "./tax";
import { DEFAULT_TAX_SETTINGS } from "./tax";

const d = (iso: string) => dayFromIso(iso)!;

/** BTC closes from `from` to `to`, price(day) given by a function. */
function btcLookup(from: string, to: string, price: (day: number) => number) {
  const closes: [number, number][] = [];
  for (let day = d(from); day <= d(to); day++) closes.push([day, price(day)]);
  return createPriceLookup(closes);
}

/** Monthly stock points from `from` for n months. */
function monthly(from: string, n: number, level: (i: number) => number): StockPoint[] {
  return Array.from({ length: n }, (_, i) => [addMonthsClamped(d(from), i), level(i)] as StockPoint);
}

function inputs(over: Partial<BenchmarkInputs> = {}): BenchmarkInputs {
  const today = d("2020-12-31");
  return {
    startDay: d("2020-01-01"),
    today,
    endDay: today,
    monthlyUsd: () => 100,
    btc: btcLookup("2019-12-01", "2020-12-31", () => 10_000),
    stock: createStockLookup(monthly("2019-12-01", 14, () => 3000), { dividendYield: 0, realUntil: today })!,
    tax: null,
    ...over,
  };
}

describe("contributionDays", () => {
  it("is the start day's day of month, clamped", () => {
    const days = contributionDays(d("2020-01-31"), d("2020-04-30"));
    expect(days).toEqual([d("2020-01-31"), d("2020-02-29"), d("2020-03-31"), d("2020-04-30")]);
  });
});

describe("dca at flat prices", () => {
  it("is worth exactly what was put in, with no drawdown", () => {
    const r = dca("bitcoin", inputs())!;
    expect(r.contributions).toBe(12);
    expect(r.contributedUsd).toBe(1200);
    expect(r.endValueUsd).toBeCloseTo(1200, 6);
    expect(r.endValueBtc).toBeCloseTo(0.12, 9);
    expect(r.endValueSats).toBeCloseTo(12_000_000, 3);
    expect(r.maxDrawdown).toBe(0);
    expect(r.worst12!.change).toBeCloseTo(0, 9); // 12 contributions + the last day = 13 samples: one 12-month window
  });
  it("stocks and bitcoin agree when both stay flat", () => {
    const c = compareBenchmarks(inputs());
    expect(c.stocks!.endValueUsd).toBeCloseTo(c.bitcoin!.endValueUsd, 6);
  });
});

describe("dca with moving prices", () => {
  it("doubling price on the last day doubles earlier units", () => {
    const today = d("2020-12-31");
    const btc = btcLookup("2019-12-01", "2020-12-31", (day) => (day === today ? 20_000 : 10_000));
    const r = dca("bitcoin", inputs({ btc }))!;
    // 12 contributions at 10,000 (Jan..Dec 1st-of-month), valued at 20,000
    expect(r.endValueUsd).toBeCloseTo(2400, 6);
    expect(r.gainUsd).toBeCloseTo(1200, 6);
  });
  it("the stock series uses the month's value, plus reinvested dividends", () => {
    const today = d("2020-12-31");
    const stock = createStockLookup(monthly("2019-12-01", 14, (i) => 3000 + i * 10), { dividendYield: 0.02, realUntil: today })!;
    const a = stock.levelOn(d("2020-03-15"));
    const b = stock.levelOn(d("2020-03-01"));
    expect(b).toBeGreaterThan(0);
    expect(a / b).toBeCloseTo((1.02) ** (14 / 365.25), 6); // same month's index, 14 days of dividends
    const flat = createStockLookup(monthly("2019-12-01", 14, () => 3000), { dividendYield: 0, realUntil: today })!;
    expect(flat.levelOn(d("2020-06-20"))).toBe(3000);
  });
  it("max drawdown includes contributions and is negative", () => {
    expect(maxDrawdown([100, 200, 100, 150])).toBeCloseTo(-0.5, 9);
    expect(maxDrawdown([1, 2, 3])).toBe(0);
    expect(maxDrawdown([])).toBe(0);
  });
  it("drawdown of a bitcoin crash", () => {
    const today = d("2020-12-31");
    // price halves in July
    const btc = btcLookup("2019-12-01", "2020-12-31", (day) => (day < d("2020-07-01") ? 10_000 : 5_000));
    const r = dca("bitcoin", inputs({ btc, today, endDay: today }))!;
    expect(r.maxDrawdown).toBeCloseTo(-1 / 3, 9); // $600 peak (6 buys at 10k) -> 6 buys + 1 at 5k = $400 in July
  });
});

describe("worstPeriod", () => {
  it("finds the worst 12-sample change", () => {
    const prices = [100, 90, 80, 70, 60, 50, 40, 30, 20, 10, 10, 10, 10, 50];
    const days = prices.map((_, i) => i);
    const w = worstPeriod(days, prices)!;
    expect(w.from).toBe(0);
    expect(w.to).toBe(12);
    expect(w.change).toBeCloseTo(-0.9, 9);
  });
  it("is null with fewer than 13 samples", () => {
    expect(worstPeriod([1, 2], [1, 2])).toBeNull();
  });
});

describe("taxes", () => {
  const flat: TaxSettings = { ...DEFAULT_TAX_SETTINGS, mode: "flat", flatShortRate: 0.3, flatLongRate: 0.15 };
  it("splits lots by the 365-day rule", () => {
    const end = d("2021-01-01");
    const shortLot = { day: end - 365, costUsd: 100, valueUsd: 200 }; // held exactly 365 days: short
    const longLot = { day: end - 366, costUsd: 100, valueUsd: 200 };
    expect(liquidationTax([shortLot], end, flat)).toBeCloseTo(30, 9);
    expect(liquidationTax([longLot], end, flat)).toBeCloseTo(15, 9);
  });
  it("a loss gives a (capped) saving, never more than the $3,000 limit times the rate", () => {
    const t = liquidationTax([{ day: 0, costUsd: 100_000, valueUsd: 10_000 }], 1000, flat);
    expect(t).toBeCloseTo(-3000 * 0.3, 6);
  });
  it("after-tax = value - tax, in the DCA result", () => {
    const today = d("2020-12-31");
    const btc = btcLookup("2019-12-01", "2020-12-31", (day) => (day === today ? 20_000 : 10_000));
    const r = dca("bitcoin", inputs({ btc, tax: flat }))!;
    // 12 lots, bought 1st of each month 2020-01-01..2020-12-01: Jan..Dec 1; held <= 365 days: all short-term
    expect(r.taxUsd).toBeCloseTo(1200 * 0.3, 6);
    expect(r.afterTaxUsd).toBeCloseTo(2400 - 360, 6);
  });
  it("no tax settings: pre-tax only", () => {
    const r = dca("stocks", inputs())!;
    expect(r.taxUsd).toBeNull();
    expect(r.afterTaxUsd).toBeNull();
  });
});

describe("projection", () => {
  it("stock path grows at the assumed rate after today", () => {
    const today = d("2020-12-31");
    const s = createStockLookup(monthly("2019-12-01", 14, () => 3000), {
      dividendYield: 0,
      realUntil: today,
      projectedReturn: 0.07,
      endDay: addMonthsClamped(today, 120),
    })!;
    const end = s.lastDay;
    const ratio = s.levelOn(end) / s.levelOn(today);
    expect(ratio).toBeCloseTo(1.07 ** ((end - today) / 365.25), 9);
    expect(s.levelOn(today + 1)).toBeCloseTo(s.levelOn(today) * 1.07 ** (1 / 365.25), 9);
  });
  it("percent-of-income contributions follow the yearly income", () => {
    const f = monthlyAmount({ kind: "percent", rate: 0.15, yearlyIncome: (y) => (y < 2021 ? 60_000 : 120_000) });
    expect(f(d("2020-05-05"))).toBeCloseTo(750, 9);
    expect(f(dayFromYmd(2022, 0, 1))).toBeCloseTo(1500, 9);
    expect(monthlyAmount({ kind: "fixed", usd: 321 })(0)).toBe(321);
  });
});

describe("realizedCagr", () => {
  it("is the compound annual growth", () => {
    const pts = monthly("2015-07-01", 121, (i) => 1000 * 1.1 ** (i / 12));
    const r = realizedCagr(pts)!;
    expect(r.cagr).toBeCloseTo(0.1, 2);
    expect(realizedCagr(pts, 0.015)!.cagr).toBeGreaterThan(r.cagr);
  });
  it("needs more than a year of data", () => {
    expect(realizedCagr(monthly("2020-01-01", 5, () => 1))).toBeNull();
  });
});
