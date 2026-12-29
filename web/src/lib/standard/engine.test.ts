/**
 * Unit tests for the Bitcoin Standard engine. Run with:  npm test  (in /web)
 *
 * Prices here are made up (e.g. "BTC costs $100 on day 0 and rises $1 a
 * day") so every expected number can be checked by hand.
 */
import { describe, expect, it } from "vitest";
import { runCalculator } from "./calculator";
import { addMonthsClamped, dayFromIso, isoFromDay } from "./days";
import { simulate } from "./engine";
import { createPriceLookup } from "./prices";
import { buildSchedule, expenseDays, paydays } from "./schedule";
import type { CashFlowEvent, DailyClose, SimulationInputs } from "./types";

const d = (iso: string) => dayFromIso(iso)!;
const iso = isoFromDay;

/** Daily closes from `from` to `to` (inclusive), price = fn(days since `from`). */
function priceSeries(from: string, to: string, fn: (i: number) => number): DailyClose[] {
  const closes: DailyClose[] = [];
  for (let day = d(from); day <= d(to); day++) closes.push([day, fn(day - d(from))]);
  return closes;
}

/** simulate() with sensible defaults; override what a test cares about. */
function run(closes: DailyClose[], events: CashFlowEvent[], over: Partial<SimulationInputs> = {}) {
  const prices = createPriceLookup(closes);
  return simulate(
    {
      startDay: prices.firstDay,
      endDay: prices.lastDay,
      events,
      startCashUsd: 0,
      cashBufferUsd: 0,
      startBtc: 0,
      startBtcCostPerBtc: 0,
      ...over,
    },
    prices,
  );
}

describe("dates", () => {
  it("clamps to the end of shorter months, measured from the anchor", () => {
    const jan31 = d("2021-01-31");
    expect(iso(addMonthsClamped(jan31, 1))).toBe("2021-02-28");
    expect(iso(addMonthsClamped(jan31, 2))).toBe("2021-03-31");
    expect(iso(addMonthsClamped(d("2024-01-31"), 1))).toBe("2024-02-29"); // leap year
    expect(iso(addMonthsClamped(d("2021-11-15"), 3))).toBe("2022-02-15"); // across a year
  });

  it("rejects impossible dates", () => {
    expect(dayFromIso("2021-02-31")).toBeNull();
    expect(dayFromIso("not a date")).toBeNull();
  });
});

describe("paycheck schedule", () => {
  const start = d("2021-01-01");
  const end = d("2021-12-31");

  it("counts paydays per frequency, starting on the switch date", () => {
    // Bi-weekly: days 0, 14, ..., 364 -> 27 paydays in 2021 (one "extra" paycheck year).
    expect(paydays(start, end, "biweekly")).toHaveLength(27);
    expect(paydays(start, end, "monthly")).toHaveLength(12);
    expect(paydays(start, end, "quarterly").map(iso)).toEqual(["2021-01-01", "2021-04-01", "2021-07-01", "2021-10-01"]);
  });

  it("uses the switch date's day of month, clamped to month end", () => {
    const days = paydays(d("2021-01-31"), d("2021-04-30"), "monthly").map(iso);
    expect(days).toEqual(["2021-01-31", "2021-02-28", "2021-03-31", "2021-04-30"]);
  });

  it("starts expenses one month after the switch", () => {
    expect(expenseDays(start, end).map(iso)[0]).toBe("2021-02-01");
    expect(expenseDays(start, end)).toHaveLength(11);
  });

  it("splits each calendar year's income evenly over its paychecks", () => {
    const events = buildSchedule({
      switchDay: d("2021-01-01"),
      endDay: d("2022-12-31"),
      frequency: "monthly",
      yearlyIncomeUsd: 60_000,
      incomeByYear: { 2022: 120_000 },
      monthlyExpensesUsd: 0,
    });
    const income = events.filter((e) => e.kind === "income");
    expect(income).toHaveLength(24);
    expect(income[0].usd).toBe(5_000); // 60,000 / 12
    expect(income[12].usd).toBe(10_000); // 2022 override: 120,000 / 12
  });
});

describe("engine", () => {
  it("hand check: monthly pay, no expenses -> BTC held = sum(income / price)", () => {
    // BTC: $100 on Jan 1, +$1 per day.
    const closes = priceSeries("2021-01-01", "2021-04-15", (i) => 100 + i);
    const prices = createPriceLookup(closes);
    const result = runCalculator(
      {
        switchDay: d("2021-01-01"),
        frequency: "monthly",
        yearlyIncomeUsd: 12_000, // $1,000 per paycheck
        monthlyExpensesUsd: 0,
        startCashUsd: 0,
        cashBufferUsd: 0,
        startBtc: 0,
        startBtcCostPerBtc: null,
      },
      prices,
    );
    // Paydays Jan 1 (day 0), Feb 1 (31), Mar 1 (59), Apr 1 (90).
    const expected = 1000 / 100 + 1000 / 131 + 1000 / 159 + 1000 / 190;
    expect(result.summary.paychecks).toBe(4);
    expect(result.summary.standard.btc).toBeCloseTo(expected, 12);
    expect(result.summary.totalIncomeUsd).toBe(4_000);
    // Baseline keeps the $4,000 as cash.
    expect(result.summary.dollars).toEqual({ cashUsd: 4_000, btc: 0, netWorthUsd: 4_000 });
    expect(result.series).toHaveLength(closes.length); // one point per day
  });

  it("spends the cash buffer before selling any BTC", () => {
    const closes = priceSeries("2021-01-01", "2021-03-31", () => 100);
    const events: CashFlowEvent[] = [
      { day: d("2021-01-01"), kind: "income", usd: 1_000 }, // -> 10 BTC
      { day: d("2021-02-01"), kind: "expense", usd: 600 }, // all from the buffer
      { day: d("2021-03-01"), kind: "expense", usd: 600 }, // 400 buffer + 200 of BTC
    ];
    // A buffer as big as the starting cash: nothing is converted at the switch.
    const { summary, sales, series } = run(closes, events, { startCashUsd: 1_000, cashBufferUsd: 1_000 });

    const feb = series.find((p) => p.day === d("2021-02-01"))!;
    expect(feb.standard.cashUsd).toBe(400);
    expect(feb.standard.btc).toBe(10);

    expect(summary.cashRanOutDay).toBe(d("2021-03-01"));
    expect(summary.standard.cashUsd).toBe(0);
    expect(sales).toHaveLength(1);
    expect(sales[0].btc).toBeCloseTo(2, 12); // $200 at $100
    expect(summary.standard.btc).toBeCloseTo(8, 12);
    expect(summary.btcRanOutDay).toBeNull();
  });

  it("sells the oldest lots first (FIFO), splitting a lot when needed", () => {
    // $100 in January, $200 in February, $400 from March on.
    const closes = priceSeries("2021-01-01", "2021-03-31", (i) => (i < 31 ? 100 : i < 59 ? 200 : 400));
    const events: CashFlowEvent[] = [
      { day: d("2021-01-01"), kind: "income", usd: 1_000 }, // lot A: 10 BTC, cost $1,000
      { day: d("2021-02-01"), kind: "income", usd: 1_000 }, // lot B: 5 BTC, cost $1,000
      { day: d("2021-03-01"), kind: "expense", usd: 4_800 }, // 12 BTC at $400: all of A + 2 of B
    ];
    const { sales, openLots, summary } = run(closes, events);

    expect(sales.map((s) => [iso(s.acquiredDay), s.btc])).toEqual([
      ["2021-01-01", 10],
      ["2021-02-01", 2],
    ]);
    expect(sales[0].proceedsUsd - sales[0].costUsd).toBeCloseTo(3_000, 9); // 4,000 - 1,000
    expect(sales[1].costUsd).toBeCloseTo(400, 9); // 2/5 of lot B's $1,000
    expect(openLots).toHaveLength(1);
    expect(openLots[0].btc).toBeCloseTo(3, 12);
    expect(openLots[0].costUsd).toBeCloseTo(600, 9);
    expect(summary.realizedShortUsd).toBeCloseTo(3_000 + 400, 9); // (800 - 400) on lot B
    expect(summary.unrealizedGainUsd).toBeCloseTo(3 * 400 - 600, 9);
  });

  it("splits realized gains into short term (<= 365 days) and long term (> 365 days)", () => {
    // Price doubles after the first day: every sale is at $200.
    const closes = priceSeries("2021-01-01", "2022-01-10", (i) => (i === 0 ? 100 : 200));
    const start = d("2021-01-01");
    const events: CashFlowEvent[] = [
      { day: start, kind: "income", usd: 1_000 }, // 10 BTC at $100
      { day: start + 365, kind: "expense", usd: 200 }, // held exactly 365 days -> short
      { day: start + 366, kind: "expense", usd: 200 }, // 366 days -> long
    ];
    const { sales, summary, years } = run(closes, events);

    expect(sales.map((s) => s.term)).toEqual(["short", "long"]);
    expect(summary.realizedShortUsd).toBeCloseTo(100, 9); // 1 BTC: 200 - 100
    expect(summary.realizedLongUsd).toBeCloseTo(100, 9);
    // Both sales happen in 2022 (day 365 = Jan 1, 2022).
    expect(years.map((y) => y.year)).toEqual([2021, 2022]);
    expect(years[1].btcSold).toBeCloseTo(2, 12);
  });

  it("goes into debt when BTC runs out, and repays it from the next paycheck", () => {
    const closes = priceSeries("2021-01-01", "2021-04-30", () => 100);
    const events: CashFlowEvent[] = [
      { day: d("2021-01-01"), kind: "income", usd: 500 }, // 5 BTC
      { day: d("2021-02-01"), kind: "expense", usd: 800 }, // 500 from BTC, 300 debt
      { day: d("2021-03-01"), kind: "income", usd: 500 }, // repay 300, buy 2 BTC
    ];
    const { summary, series } = run(closes, events);

    const feb = series.find((p) => p.day === d("2021-02-01"))!;
    expect(feb.standard.btc).toBe(0);
    expect(feb.standard.cashUsd).toBeCloseTo(-300, 9);
    expect(summary.btcRanOutDay).toBe(d("2021-02-01"));
    expect(summary.standard.cashUsd).toBeCloseTo(0, 9);
    expect(summary.standard.btc).toBeCloseTo(2, 12);
    expect(summary.btcBought).toBeCloseTo(7, 12);
  });

  it("keeps starting BTC in both scenarios, as a lot dated at the switch", () => {
    const closes = priceSeries("2021-01-01", "2021-02-15", (i) => (i === 0 ? 100 : 300));
    const { summary, openLots } = run(closes, [], {
      startBtc: 1,
      startBtcCostPerBtc: 50,
      startCashUsd: 10,
      cashBufferUsd: 10, // keep the $10 as cash, so only the starting BTC is in play
    });

    expect(openLots).toEqual([{ acquiredDay: d("2021-01-01"), btc: 1, costUsd: 50 }]);
    expect(summary.dollars.btc).toBe(1);
    expect(summary.standard.netWorthUsd).toBe(310);
    expect(summary.differenceUsd).toBe(0); // no income: the scenarios are identical
    expect(summary.unrealizedGainUsd).toBe(250);
  });

  it("goes into debt in both scenarios when spending exceeds everything held", () => {
    const closes = priceSeries("2021-01-01", "2021-02-15", () => 100);
    const events: CashFlowEvent[] = [{ day: d("2021-02-01"), kind: "expense", usd: 50 }];
    const { summary } = run(closes, events, { startCashUsd: 20 });
    expect(summary.dollars.cashUsd).toBe(-30);
    expect(summary.dollarsDebtDay).toBe(d("2021-02-01"));
    expect(summary.standard.cashUsd).toBeCloseTo(-30, 9); // 0.2 BTC sold for $20, $30 of debt
    expect(summary.btcRanOutDay).toBe(d("2021-02-01"));
  });

  it("forward-fills missing days in the price history", () => {
    const prices = createPriceLookup([
      [100, 10],
      [103, 13],
    ]);
    expect([100, 101, 102, 103].map(prices.closeOn)).toEqual([10, 10, 10, 13]);
    expect(() => prices.closeOn(99)).toThrow();
  });
});

describe("cash buffer and the switch-date conversion", () => {
  it("converts starting cash above the buffer to BTC at the switch date's close", () => {
    // $100 on the switch date, $200 afterwards.
    const closes = priceSeries("2021-01-01", "2021-02-15", (i) => (i === 0 ? 100 : 200));
    const start = d("2021-01-01");
    const { summary, openLots, series, years } = run(closes, [], {
      startCashUsd: 10_000,
      startBtc: 1,
      startBtcCostPerBtc: 50,
    });

    // Starting BTC first (oldest), then the conversion lot: cost basis = the dollars converted.
    expect(openLots).toEqual([
      { acquiredDay: start, btc: 1, costUsd: 50 },
      { acquiredDay: start, btc: 100, costUsd: 10_000 },
    ]);
    expect(summary.convertedAtSwitchUsd).toBe(10_000);
    expect(summary.convertedAtSwitchBtc).toBe(100);
    expect(summary.startBufferUsd).toBe(0);
    expect(summary.btcBought).toBe(100); // the conversion counts as bought
    expect(years[0].btcBought).toBe(100);
    expect(series[0].standard).toEqual({ cashUsd: 0, btc: 101, netWorthUsd: 10_100 });

    // Bitcoin Standard: 101 BTC at $200. Dollars: the cash stays cash, the starting BTC is held.
    expect(summary.standard).toEqual({ cashUsd: 0, btc: 101, netWorthUsd: 20_200 });
    expect(summary.dollars).toEqual({ cashUsd: 10_000, btc: 1, netWorthUsd: 10_200 });
    expect(summary.differenceUsd).toBe(10_000);
    expect(summary.unrealizedGainUsd).toBe(101 * 200 - 10_050);
  });

  it("pays expenses from the buffer, then by selling BTC FIFO at the day's close", () => {
    // $100 in January, $150 in February, $200 from March on.
    const closes = priceSeries("2021-01-01", "2021-04-15", (i) => (i < 31 ? 100 : i < 59 ? 150 : 200));
    const events: CashFlowEvent[] = [
      { day: d("2021-01-15"), kind: "income", usd: 1_000 }, // 10 BTC at $100 (a newer lot)
      { day: d("2021-02-01"), kind: "expense", usd: 1_500 }, // all from the $2,000 buffer
      { day: d("2021-03-01"), kind: "expense", usd: 1_500 }, // $500 buffer + $1,000 = 5 BTC at $200
      { day: d("2021-04-01"), kind: "expense", usd: 400 }, // 2 BTC at $200, still the conversion lot
    ];
    const { summary, series, sales, years } = run(closes, events, { startCashUsd: 10_000, cashBufferUsd: 2_000 });

    expect(summary.startBufferUsd).toBe(2_000);
    expect(summary.convertedAtSwitchBtc).toBe(80); // $8,000 at $100
    const feb = series.find((p) => p.day === d("2021-02-01"))!;
    expect(feb.standard.cashUsd).toBe(500);
    expect(feb.standard.btc).toBeCloseTo(90, 12);

    expect(summary.cashRanOutDay).toBe(d("2021-03-01"));
    // Both sales come out of the switch-date lot (acquired first), not the January 15 paycheck.
    expect(sales.map((s) => [iso(s.acquiredDay), s.btc])).toEqual([
      ["2021-01-01", 5],
      ["2021-01-01", 2],
    ]);
    expect(summary.btcSold).toBeCloseTo(7, 12);
    expect(summary.standard.cashUsd).toBe(0);
    expect(summary.standard.btc).toBeCloseTo(83, 12); // 80 + 10 - 7
    expect(summary.btcBought).toBeCloseTo(90, 12);
    expect(years[0].btcBought).toBeCloseTo(90, 12); // conversion + paycheck
    // Dollars baseline: 10,000 + 1,000 - 3,400, no BTC.
    expect(summary.dollars).toEqual({ cashUsd: 7_600, btc: 0, netWorthUsd: 7_600 });
  });

  it("realizes gains on the converted BTC: short term up to 365 days, long term after", () => {
    const closes = priceSeries("2021-01-01", "2022-01-10", (i) => (i === 0 ? 100 : 300));
    const start = d("2021-01-01");
    const events: CashFlowEvent[] = [
      { day: start + 30, kind: "expense", usd: 300 }, // 1 BTC, cost $100 -> +$200 short
      { day: start + 365, kind: "expense", usd: 600 }, // 2 BTC, held exactly 365 days -> +$400 short
      { day: start + 366, kind: "expense", usd: 900 }, // 3 BTC, 366 days -> +$600 long
    ];
    const { summary, sales } = run(closes, events, { startCashUsd: 1_000 }); // 10 BTC at $100

    expect(sales.map((s) => s.term)).toEqual(["short", "short", "long"]);
    expect(summary.realizedShortUsd).toBeCloseTo(600, 9);
    expect(summary.realizedLongUsd).toBeCloseTo(600, 9);
    expect(summary.standard.btc).toBeCloseTo(4, 12);
    expect(summary.costBasisUsd).toBeCloseTo(400, 9);
  });

  it("keeps all the cash when the buffer is larger than the starting cash", () => {
    const closes = priceSeries("2021-01-01", "2021-03-31", (i) => (i === 0 ? 100 : 400));
    const events: CashFlowEvent[] = [{ day: d("2021-02-01"), kind: "expense", usd: 300 }];
    const { summary, openLots } = run(closes, events, { startCashUsd: 1_000, cashBufferUsd: 5_000 });

    expect(summary.startBufferUsd).toBe(1_000);
    expect(summary.convertedAtSwitchUsd).toBe(0);
    expect(summary.convertedAtSwitchBtc).toBe(0);
    expect(summary.btcBought).toBe(0);
    expect(openLots).toEqual([]);
    expect(summary.standard).toEqual({ cashUsd: 700, btc: 0, netWorthUsd: 700 });
    expect(summary.standard).toEqual(summary.dollars); // nothing converted, no income: same as dollars
  });

  it("is one-time: paychecks go to BTC and never top the buffer back up", () => {
    const closes = priceSeries("2021-01-01", "2021-04-30", () => 100);
    const events: CashFlowEvent[] = [
      { day: d("2021-02-01"), kind: "expense", usd: 500 }, // empties the $500 buffer
      { day: d("2021-02-15"), kind: "income", usd: 1_000 }, // 10 BTC, buffer stays at 0
      { day: d("2021-03-01"), kind: "expense", usd: 200 }, // 2 BTC sold
    ];
    const { summary, series } = run(closes, events, { startCashUsd: 500, cashBufferUsd: 500 });

    const afterPay = series.find((p) => p.day === d("2021-02-15"))!;
    expect(afterPay.standard).toEqual({ cashUsd: 0, btc: 10, netWorthUsd: 1_000 });
    expect(summary.cashRanOutDay).toBe(d("2021-03-01"));
    expect(summary.standard.cashUsd).toBe(0);
    expect(summary.standard.btc).toBeCloseTo(8, 12);
  });

  it("with no buffer, the first bill is paid by selling BTC", () => {
    const closes = priceSeries("2021-01-01", "2021-03-31", () => 100);
    const events: CashFlowEvent[] = [{ day: d("2021-02-01"), kind: "expense", usd: 100 }];
    const { summary } = run(closes, events, { startCashUsd: 1_000 });

    expect(summary.cashRanOutDay).toBe(d("2021-02-01"));
    expect(summary.btcSold).toBeCloseTo(1, 12);
    expect(summary.standard.btc).toBeCloseTo(9, 12);
    expect(summary.standard.netWorthUsd).toBeCloseTo(900, 9);
    expect(summary.dollars.netWorthUsd).toBe(900); // flat price: same net worth either way
  });

  it("runCalculator passes the buffer through", () => {
    const prices = createPriceLookup(priceSeries("2021-01-01", "2021-03-31", () => 100));
    const base = {
      switchDay: d("2021-01-01"),
      frequency: "monthly" as const,
      yearlyIncomeUsd: 0,
      monthlyExpensesUsd: 0,
      startCashUsd: 5_000,
      startBtc: 0,
      startBtcCostPerBtc: null,
    };
    expect(runCalculator({ ...base, cashBufferUsd: 0 }, prices).summary.standard.btc).toBe(50);
    expect(runCalculator({ ...base, cashBufferUsd: 1_000 }, prices).summary.standard).toEqual({
      cashUsd: 1_000,
      btc: 40,
      netWorthUsd: 5_000,
    });
  });
});
