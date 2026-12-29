/**
 * Taxes in the engine (April 15 payments, carryforwards), lot methods
 * (FIFO / HIFO / LIFO and "Best") and the forward projection.
 * Run with:  npm test
 */
import { describe, expect, it } from "vitest";
import { dayFromIso, isoFromDay } from "./days";
import { simulate } from "./engine";
import { FIFO, HIFO, LIFO, type LotSelector } from "./lots";
import { DEFAULT_TAX_INPUTS, finalAfterTax, historyOnly, type ModelSettings, runModel } from "./model";
import { createPriceLookup } from "./prices";
import { pricePath, SCENARIOS, withProjection } from "./projection";
import { buildSchedule, monthlyProjection } from "./schedule";
import { DEFAULT_TAX_SETTINGS, type TaxSettings } from "./tax";
import type { CashFlowEvent, DailyClose, SimulationInputs } from "./types";

const d = (iso: string) => dayFromIso(iso)!;

function priceSeries(from: string, to: string, fn: (i: number) => number): DailyClose[] {
  const closes: DailyClose[] = [];
  for (let day = d(from); day <= d(to); day++) closes.push([day, fn(day - d(from))]);
  return closes;
}

function run(closes: DailyClose[], events: CashFlowEvent[], over: Partial<SimulationInputs> = {}, selector: LotSelector = FIFO) {
  const prices = createPriceLookup(closes);
  return simulate(
    { startDay: prices.firstDay, endDay: prices.lastDay, events, startCashUsd: 0, cashBufferUsd: 0, startBtc: 0, startBtcCostPerBtc: 0, ...over },
    prices,
    selector,
  );
}

const flat: TaxSettings = { ...DEFAULT_TAX_SETTINGS, mode: "flat", flatShortRate: 0.3, flatLongRate: 0.15 };
const brackets: TaxSettings = { ...DEFAULT_TAX_SETTINGS, niit: false }; // single, $60,000 other income

describe("taxes in the engine", () => {
  // 100 BTC bought at $100 on the switch date; $200 from the next day on.
  const closes = priceSeries("2021-01-01", "2022-06-30", (i) => (i === 0 ? 100 : 200));
  const events: CashFlowEvent[] = [{ day: d("2021-06-01"), kind: "expense", usd: 2_000 }]; // 10 BTC, +$1,000 short term

  it("pays each year's tax on April 15 of the next year by selling BTC, which realizes new gains", () => {
    const r = run(closes, events, { startCashUsd: 10_000, tax: flat });

    expect(r.taxYears).toHaveLength(1);
    expect(r.taxYears[0]).toMatchObject({ year: 2021, taxUsd: 300 }); // 30% of $1,000

    const before = r.series.find((p) => p.day === d("2022-04-14"))!;
    const after = r.series.find((p) => p.day === d("2022-04-15"))!;
    expect(before.taxOwedUsd).toBeCloseTo(300, 9); // 2021's bill, still unpaid
    expect(before.standard.btc).toBeCloseTo(90, 12);
    // Paid: $300 = 1.5 BTC at $200, from the switch lot (cost $150), held 469 days -> long term +$150.
    expect(after.standard.btc).toBeCloseTo(88.5, 12);
    const taxSale = r.sales[r.sales.length - 1];
    expect(isoFromDay(taxSale.day)).toBe("2022-04-15");
    expect(taxSale.term).toBe("long");
    expect(after.taxOwedUsd).toBeCloseTo(22.5, 9); // 15% of the new $150 gain, accrued for 2022

    const row2022 = r.years.find((y) => y.year === 2022)!;
    expect(row2022.taxesPaidUsd).toBe(300);
    expect(row2022.btcSoldForTaxes).toBeCloseTo(1.5, 12);
    expect(row2022.taxOwedUsd).toBeCloseTo(22.5, 9);
    expect(r.summary.taxesPaidUsd).toBe(300);
    expect(r.summary.owed).toEqual([{ year: 2022, usd: 22.5, dueDay: d("2023-04-15"), accrued: true }]);
    expect(r.summary.afterTaxNetWorthUsd).toBeCloseTo(88.5 * 200 - 22.5, 6);
    // The dollars baseline pays no capital gains tax.
    expect(r.summary.dollars.netWorthUsd).toBe(8_000);
    expect(r.summary.afterTaxDifferenceUsd).toBeCloseTo(88.5 * 200 - 22.5 - 8_000, 6);
  });

  it("shows this year's tax as accrued before the year ends", () => {
    const r = run(priceSeries("2021-01-01", "2021-09-30", (i) => (i === 0 ? 100 : 200)), events, { startCashUsd: 10_000, tax: flat });
    expect(r.taxYears).toHaveLength(0);
    expect(r.summary.owed).toEqual([{ year: 2021, usd: 300, dueDay: d("2022-04-15"), accrued: true }]);
    expect(r.summary.afterTaxNetWorthUsd).toBeCloseTo(90 * 200 - 300, 6);
  });

  it("without taxes nothing changes", () => {
    const r = run(closes, events, { startCashUsd: 10_000 });
    expect(r.summary.taxOwedUsd).toBe(0);
    expect(r.summary.afterTaxNetWorthUsd).toBe(r.summary.standard.netWorthUsd);
    expect(r.summary.standard.btc).toBeCloseTo(90, 12);
  });

  it("carries losses forward: $3,000 a year against other income, received as a saving on April 15", () => {
    // 100 BTC bought at $200, then BTC halves: selling 50 BTC for $5,000 is a $5,000 short-term loss.
    const r = run(
      priceSeries("2021-01-01", "2023-06-30", (i) => (i === 0 ? 200 : 100)),
      [{ day: d("2021-03-01"), kind: "expense", usd: 5_000 }],
      { startCashUsd: 20_000, tax: brackets },
    );
    expect(r.taxYears.map((t) => [t.year, Math.round(t.taxUsd), t.carryOut.shortUsd])).toEqual([
      [2021, -660, 2_000], // 3,000 at 22% (2021: $40,525-$86,375), 2,000 carried
      [2022, -440, 0], // the 2,000 carryforward, at 22%
    ]);
    // Each saving is received on April 15 and converted to BTC at $100.
    expect(r.years.find((y) => y.year === 2022)!.taxesPaidUsd).toBeCloseTo(-660, 6);
    expect(r.summary.standard.btc).toBeCloseTo(50 + 6.6 + 4.4, 9);
  });
});

describe("lot methods", () => {
  // Lots at $100 (Jan) and $300 (Feb); a bill paid at $200 (Mar).
  const closes = priceSeries("2021-01-01", "2021-04-30", (i) => (i < 31 ? 100 : i < 59 ? 300 : 200));
  const events: CashFlowEvent[] = [
    { day: d("2021-01-01"), kind: "income", usd: 1_000 }, // 10 BTC @ $100
    { day: d("2021-02-01"), kind: "income", usd: 3_000 }, // 10 BTC @ $300
    { day: d("2021-03-01"), kind: "income", usd: 1_000 }, // 5 BTC @ $200
    { day: d("2021-03-15"), kind: "expense", usd: 400 }, // 2 BTC @ $200
  ];

  it("FIFO, HIFO and LIFO pick different lots", () => {
    const lotOf = (sel: LotSelector) => run(closes, events, {}, sel).sales.map((s) => [isoFromDay(s.acquiredDay), s.proceedsUsd - s.costUsd]);
    expect(lotOf(FIFO)).toEqual([["2021-01-01", 200]]); // oldest, cost $100: +$200
    expect(lotOf(HIFO)).toEqual([["2021-02-01", -200]]); // highest cost, $300: -$200
    expect(lotOf(LIFO)).toEqual([["2021-03-01", 0]]); // newest, cost $200
  });

  const history = createPriceLookup(closes);
  const scenario = {
    startDay: history.firstDay,
    startCashUsd: 0,
    cashBufferUsd: 0,
    startBtc: 0,
    startBtcCostPerBtc: null,
    buildEvents: () => events,
  };
  const settings = (over: Partial<ModelSettings>): ModelSettings => ({
    lotMethod: "best",
    tax: { ...DEFAULT_TAX_INPUTS, mode: "flat" },
    projection: { years: 0, scenario: "base", cagr: 0.25, raise: 0, inflation: 0 },
    ...over,
  });

  it('"Best" runs FIFO and HIFO and keeps the higher after-tax net worth', () => {
    const best = runModel(scenario, settings({}), history);
    expect(best.method).toBe("hifo");
    const { fifo, hifo } = best.compared!;
    // FIFO owes 30% of +$200; HIFO's -$200 is a loss worth 30% of $200 against other income.
    expect(fifo.summary.taxOwedUsd).toBeCloseTo(60, 9);
    expect(hifo.summary.taxOwedUsd).toBeCloseTo(-60, 9);
    expect(finalAfterTax(best.result)).toBe(Math.max(finalAfterTax(fifo), finalAfterTax(hifo)));
    expect(finalAfterTax(hifo) - finalAfterTax(fifo)).toBeCloseTo(120, 6);
  });

  it('"Best" keeps FIFO on a tie (e.g. no taxes), and a forced method is used as is', () => {
    expect(runModel(scenario, settings({ tax: null }), history).method).toBe("fifo");
    const forced = runModel(scenario, settings({ lotMethod: "fifo" }), history);
    expect(forced.method).toBe("fifo");
    expect(forced.compared).toBeNull();
    expect(forced.result.lotMethod).toBe("FIFO");
  });
});

describe("forward projection", () => {
  const closes = priceSeries("2024-01-01", "2026-10-08", (i) => 40_000 + i * 40);
  const history = createPriceLookup(closes);
  const today = history.lastDay;
  const todayPrice = history.closeOn(today);

  it.each(SCENARIOS.map((s) => s.key))("the %s price path starts at today's close (no jump)", (key) => {
    const path = pricePath(key, 0.25, today, todayPrice);
    expect(path(today)).toBeCloseTo(todayPrice, 6);
    expect(Math.abs(path(today + 1) / todayPrice - 1)).toBeLessThan(0.01);
    const prices = withProjection(history, today + 400, path);
    expect(prices.closeOn(today)).toBe(todayPrice); // history untouched
    expect(prices.lastDay).toBe(today + 400);
  });

  it("compounds the CAGR smoothly", () => {
    const path = pricePath("base", 0.25, today, todayPrice);
    expect(path(today + 3 * 365.25) / todayPrice).toBeCloseTo(1.25 ** 3, 9);
  });

  it.each(SCENARIOS.map((s) => s.key))("runs the engine past today with no jump in net worth (%s)", (key) => {
    const run = runModel(
      {
        startDay: d("2025-01-01"),
        startCashUsd: 50_000,
        cashBufferUsd: 0,
        startBtc: 0,
        startBtcCostPerBtc: null,
        buildEvents: () => [],
      },
      { lotMethod: "fifo", tax: DEFAULT_TAX_INPUTS, projection: { years: 3, scenario: key, cagr: 0.25, raise: 0.03, inflation: 0.03 } },
      history,
    );
    const r = run.result;
    const i = r.series.findIndex((p) => p.day === today);
    const [now, next] = [r.series[i], r.series[i + 1]];
    expect(now.projected).toBe(false);
    expect(next.projected).toBe(true);
    expect(next.standard.btc).toBe(now.standard.btc);
    expect(Math.abs(next.standard.netWorthUsd / now.standard.netWorthUsd - 1)).toBeLessThan(0.01);
    // Today's summary is unchanged by the projection; the projection has its own.
    expect(r.summary.endDay).toBe(today);
    expect(r.projection!.endDay).toBe(d("2029-10-08"));
    expect(run.projection!.endPriceUsd).toBeCloseTo(r.projection!.btcUsd, 6);
    // 2026 is split at today: a real row and a projected one.
    expect(r.years.filter((y) => y.year === 2026).map((y) => y.projected)).toEqual([false, true]);
  });

  it("continues the estimate schedule with a yearly raise and expense inflation (from next year)", () => {
    const events = buildSchedule({
      switchDay: d("2026-01-01"),
      endDay: d("2028-12-31"),
      frequency: "monthly",
      yearlyIncomeUsd: 12_000,
      monthlyExpensesUsd: 1_000,
      growth: { baseYear: 2026, raise: 0.1, inflation: 0.05 },
    });
    const on = (iso: string, kind: string) => events.find((e) => e.day === d(iso) && e.kind === kind)!.usd;
    expect(on("2026-12-01", "income")).toBeCloseTo(1_000, 9); // this year: as entered
    expect(on("2027-01-01", "income")).toBeCloseTo(1_100, 9);
    expect(on("2028-06-01", "income")).toBeCloseTo(1_210, 9);
    expect(on("2026-12-01", "expense")).toBeCloseTo(1_000, 9);
    expect(on("2028-06-01", "expense")).toBeCloseTo(1_000 * 1.05 ** 2, 9);
  });

  it("projects bank data as one income and one expense a month after today, growing yearly", () => {
    const events = monthlyProjection({
      fromDay: d("2026-10-08"),
      toDay: d("2027-03-31"),
      monthlyIncomeUsd: 3_000,
      monthlyExpensesUsd: 2_000,
      growth: { baseYear: 2026, raise: 0.03, inflation: 0.1 },
    });
    expect(events.map((e) => [isoFromDay(e.day), e.kind, Math.round(e.usd)])).toEqual([
      ["2026-11-08", "income", 3_000],
      ["2026-11-08", "expense", 2_000],
      ["2026-12-08", "income", 3_000],
      ["2026-12-08", "expense", 2_000],
      ["2027-01-08", "income", 3_090],
      ["2027-01-08", "expense", 2_200],
      ["2027-02-08", "income", 3_090],
      ["2027-02-08", "expense", 2_200],
      ["2027-03-08", "income", 3_090],
      ["2027-03-08", "expense", 2_200],
    ]);
  });
});

describe("History view: historyOnly()", () => {
  const closes = priceSeries("2024-01-01", "2026-10-08", (i) => 40_000 + i * 40 + 5_000 * Math.sin(i / 30));
  const history = createPriceLookup(closes);
  const today = history.lastDay;
  const scenario = {
    startDay: d("2024-06-01"),
    startCashUsd: 50_000,
    cashBufferUsd: 0,
    startBtc: 0,
    startBtcCostPerBtc: null,
    buildEvents: (endDay: number) =>
      Array.from({ length: 40 }, (_, m) => ({ day: d("2024-07-01") + m * 30, kind: "expense" as const, usd: 1_500 })).filter((e) => e.day <= endDay),
  };
  const full: ModelSettings = { lotMethod: "best", tax: DEFAULT_TAX_INPUTS, projection: { years: 5, scenario: "base", cagr: 0.25, raise: 0.03, inflation: 0.03 } };

  it("turns the projection off and leaves settings without one as they are", () => {
    expect(historyOnly(full).projection.years).toBe(0);
    expect(historyOnly(full).projection.scenario).toBe("base");
    const off = historyOnly(full);
    expect(historyOnly(off)).toBe(off);
  });

  it("runs on real prices only: no projected points, rows or summary, ending today", () => {
    const run = runModel(scenario, historyOnly(full), history);
    expect(run.projection).toBeNull();
    expect(run.result.projection ?? null).toBeNull();
    expect(run.result.series.every((p) => !p.projected)).toBe(true);
    expect(run.result.years.every((y) => !y.projected)).toBe(true);
    expect(run.result.summary.endDay).toBe(today);
    expect(run.result.series.at(-1)!.day).toBe(today);
  });

  it("matches the full run up to today, and picks the Best lot method on today's numbers", () => {
    const fifoFull = runModel(scenario, { ...full, lotMethod: "fifo" }, history);
    const fifoHist = runModel(scenario, historyOnly({ ...full, lotMethod: "fifo" }), history);
    expect(fifoHist.result.summary.afterTaxNetWorthUsd).toBeCloseTo(fifoFull.result.summary.afterTaxNetWorthUsd, 6);
    const best = runModel(scenario, historyOnly(full), history);
    const { fifo, hifo } = best.compared!;
    const winner = finalAfterTax(hifo) > finalAfterTax(fifo) ? "hifo" : "fifo";
    expect(best.method).toBe(winner);
    expect(fifo.projection ?? null).toBeNull(); // the comparison itself has no projection
  });
});
