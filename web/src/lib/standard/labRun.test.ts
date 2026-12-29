/**
 * The calculator job the lab runs in its web worker (labRun.ts): the current
 * setup plus compared saved scenarios, and how stress tests change outcomes.
 * Run with:  npm test
 */
import { describe, expect, it } from "vitest";
import type { CalculatorInputs } from "./calculator";
import { dayFromIso } from "./days";
import { applyStress } from "./lab";
import { computeLabJob, type LabJob } from "./labRun";
import { scaleFutureExpenses } from "./model";
import { createPriceLookup } from "./prices";
import { DEFAULT_SETTINGS_VALUES, parseSettings } from "./settings";
import type { CashFlowEvent, DailyClose } from "./types";

const d = (iso: string) => dayFromIso(iso)!;

// Three years of a steadily rising BTC (from $20,000, +40%/yr).
const closes: DailyClose[] = [];
for (let day = d("2023-01-01"); day <= d("2025-12-31"); day++) closes.push([day, 20_000 * Math.pow(1.4, (day - d("2023-01-01")) / 365.25)]);
const prices = createPriceLookup(closes);

const inputs: CalculatorInputs = {
  switchDay: d("2023-01-01"),
  frequency: "monthly",
  yearlyIncomeUsd: 60_000,
  monthlyExpensesUsd: 3_000,
  startCashUsd: 10_000,
  cashBufferUsd: 0,
  startBtc: 0,
  startBtcCostPerBtc: null,
};
const model = (v = DEFAULT_SETTINGS_VALUES) => parseSettings(v).settings!;
const job = (over: Partial<LabJob> = {}): LabJob => ({ source: { kind: "estimates", inputs }, current: model(), compare: [], ...over });

describe("computeLabJob", () => {
  it("returns the current run, its summary, and one summary per compared scenario", () => {
    const crash = model(applyStress("crash80", DEFAULT_SETTINGS_VALUES));
    const r = computeLabJob(job({ compare: [{ id: "crash", settings: crash, cashBufferUsd: 5_000 }] }), prices);
    expect(r.run).not.toBeNull();
    expect(r.currentRow!.id).toBe("current");
    expect(r.compared.map((c) => c.id)).toEqual(["crash"]);
    // "Best": the FIFO / HIFO runs come back without their daily series (only summaries are shown).
    expect(r.run!.compared!.fifo.series).toEqual([]);
    expect(r.run!.result.series.length).toBeGreaterThan(1000);
    // Compared series are sampled (≤ ~600 points) and end on the projection's last day.
    const c = r.compared[0];
    expect(c.series.length).toBeLessThanOrEqual(602);
    expect(c.series[c.series.length - 1][0]).toBe(r.run!.result.series[r.run!.result.series.length - 1].day);
    // An 80% crash ends with less than the base scenario.
    expect(c.endNetWorthUsd).toBeLessThan(r.currentRow!.endNetWorthUsd);
    expect(["FIFO", "HIFO"]).toContain(c.method.toUpperCase());
  });

  it("expenses +50% leaves the past alone and costs BTC in the future", () => {
    const base = computeLabJob(job(), prices);
    const pricier = computeLabJob(job({ current: model(applyStress("expenses50", DEFAULT_SETTINGS_VALUES)) }), prices);
    expect(pricier.run!.result.summary.standard.btc).toBeCloseTo(base.run!.result.summary.standard.btc, 10); // up to today: identical
    expect(pricier.currentRow!.btcAtEnd).toBeLessThan(base.currentRow!.btcAtEnd);
  });

  it("flags the year BTC runs out", () => {
    const broke = computeLabJob(
      job({ source: { kind: "estimates", inputs: { ...inputs, yearlyIncomeUsd: 12_000, monthlyExpensesUsd: 4_000 } } }),
      prices,
    );
    expect(broke.currentRow!.btcRanOutYear).toBe(2023);
  });
});

describe("scaleFutureExpenses", () => {
  it("scales only expenses after today", () => {
    const events: CashFlowEvent[] = [
      { day: 10, kind: "expense", usd: 100 },
      { day: 20, kind: "income", usd: 100 },
      { day: 21, kind: "expense", usd: 100 },
    ];
    expect(scaleFutureExpenses(events, 15, 1.5).map((e) => e.usd)).toEqual([100, 100, 150]);
    expect(scaleFutureExpenses(events, 15, 1)).toBe(events);
  });
});
