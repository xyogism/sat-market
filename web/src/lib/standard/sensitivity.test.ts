import { describe, expect, it } from "vitest";
import { analysisFromHash, analysisHash, calculatorHref, DEFAULT_ANALYSIS, decodeAnalysis, encodeAnalysis, parseAnalysis, sanitizeAnalysis, targetYears } from "./analysis";
import { dayFromIso, isoFromDay } from "./days";
import { DEFAULT_FORM } from "./form";
import { shareFromHash } from "./lab";
import { DEFAULT_MODEL_SETTINGS, type ModelSettings } from "./model";
import { createPriceLookup } from "./prices";
import { paydays } from "./schedule";
import {
  bisect,
  entryPoints,
  evaluate,
  extremeDay,
  gridOrder,
  incomeSteps,
  metricValue,
  monthlySwitchDays,
  niceRound,
  type Outcome,
  type PriceCache,
  rateSteps,
  runSensTask,
  scanColumn,
  type SensBase,
  settingsCovering,
  solveGoal,
  targetDay,
  yearsToCover,
} from "./sensitivity";
import { DEFAULT_SETTINGS_VALUES } from "./settings";
import type { DailyClose } from "./types";

const d = (iso: string) => dayFromIso(iso)!;
/** A flat $10,000 BTC for 2021: no gains, so net worth = income - expenses (hand-checkable). */
const FLAT = createPriceLookup(Array.from({ length: 365 }, (_, i) => [d("2021-01-01") + i, 10_000] as DailyClose));
const NO_TAX: ModelSettings = { lotMethod: "fifo", tax: null, projection: { ...DEFAULT_MODEL_SETTINGS.projection, years: 0 } };
const BASE: SensBase = { switchDay: d("2021-01-01"), frequency: "biweekly", startCashUsd: 0, cashBufferUsd: 0, startBtc: 0, startBtcCostPerBtc: null };
const TODAY = FLAT.lastDay; // 2021-12-31
// 27 bi-weekly paydays (Jan 1 + 14k up to Dec 31), 11 monthly bills (Feb 1 ... Dec 1).
const PAYDAYS = paydays(BASE.switchDay, TODAY, "biweekly").length;
const BILLS = 11;
const netAt = (income: number, rate: number) => (income / 26) * PAYDAYS - (income / 12) * (1 - rate) * BILLS;
const cache = (): PriceCache => new Map();

describe("evaluate + metrics", () => {
  it("matches the hand count on a flat price (no tax, no gains)", () => {
    expect(PAYDAYS).toBe(27);
    const o = evaluate(BASE, { incomeUsd: 52_000, flow: { kind: "rate", rate: 0.1 } }, NO_TAX, TODAY, FLAT, cache())!;
    expect(o.netWorthUsd).toBeCloseTo(netAt(52_000, 0.1), 6);
    expect(o.btc).toBeCloseTo(netAt(52_000, 0.1) / 10_000, 9);
    expect(o.dollarsUsd).toBeCloseTo(netAt(52_000, 0.1), 6); // flat price: same as dollars
    expect(o.ranOutDay).toBeNull();
    // Fixed expenses.
    const f = evaluate(BASE, { incomeUsd: 52_000, flow: { kind: "fixed", monthlyUsd: 3_000 } }, NO_TAX, TODAY, FLAT, cache())!;
    expect(f.netWorthUsd).toBeCloseTo(2_000 * 27 - 3_000 * 11, 6);
  });

  it("stops at the target date, and is n/a when the switch is after it", () => {
    const mid = d("2021-06-30");
    const o = evaluate(BASE, { incomeUsd: 52_000, flow: { kind: "rate", rate: 0.1 } }, NO_TAX, mid, FLAT, cache())!;
    const pays = paydays(BASE.switchDay, mid, "biweekly").length; // 13
    expect(o.netWorthUsd).toBeCloseTo(2_000 * pays - (52_000 / 12) * 0.9 * 5, 6); // bills Feb..Jun
    expect(evaluate({ ...BASE, switchDay: d("2021-07-01") }, { incomeUsd: 1, flow: { kind: "rate", rate: 0 } }, NO_TAX, mid, FLAT, cache())).toBeNull();
  });

  it("metric values: USD, sats, BTC and versus dollars", () => {
    const o: Outcome = { netWorthUsd: 50_000, btc: 0.5, btcUsd: 100_000, dollarsUsd: 30_000, ranOutDay: null, method: "fifo" };
    expect(metricValue(o, "usd", false)).toBe(50_000);
    expect(metricValue(o, "usd", true)).toBe(20_000);
    expect(metricValue(o, "sats", false)).toBeCloseTo(50_000_000);
    expect(metricValue(o, "sats", true)).toBeCloseTo(20_000_000);
    expect(metricValue(o, "btc", false)).toBe(0.5);
    expect(metricValue(o, "btc", true)).toBeCloseTo(0.2);
  });

  it("runs into the projection on the assumed path (0% growth = flat), covering the target", () => {
    const flatFuture: ModelSettings = { ...NO_TAX, projection: { ...NO_TAX.projection, years: 0, scenario: "base", cagr: 0, raise: 0, inflation: 0 } };
    const target = targetDay(2022, TODAY);
    expect(isoFromDay(target)).toBe("2022-12-31");
    expect(yearsToCover(target, TODAY)).toBe(1);
    expect(yearsToCover(TODAY, TODAY)).toBe(0);
    const s = settingsCovering(flatFuture, target, TODAY);
    expect(s.projection.years).toBe(1);
    const c = cache();
    const o = evaluate(BASE, { incomeUsd: 52_000, flow: { kind: "rate", rate: 0.25 } }, s, target, FLAT, c)!;
    const pays = paydays(BASE.switchDay, target, "biweekly").length;
    expect(o.netWorthUsd).toBeCloseTo(2_000 * pays - (52_000 / 12) * 0.75 * 23, 4);
    expect(o.btcUsd).toBeCloseTo(10_000, 6);
    evaluate(BASE, { incomeUsd: 60_000, flow: { kind: "rate", rate: 0.1 } }, s, target, FLAT, c);
    expect(c.size).toBe(1); // one projected path, built once
    expect(targetDay("today", TODAY)).toBe(TODAY);
  });
});

describe("grid generation", () => {
  it("log-spaced nice incomes, both ends included", () => {
    const xs = incomeSteps(20_000, 300_000, 16);
    expect(xs[0]).toBe(20_000);
    expect(xs[xs.length - 1]).toBe(300_000);
    expect(xs.length).toBeGreaterThanOrEqual(14);
    expect(new Set(xs).size).toBe(xs.length);
    for (let i = 1; i < xs.length; i++) {
      expect(xs[i]).toBeGreaterThan(xs[i - 1]);
      expect(xs[i] / xs[i - 1]).toBeLessThan(1.35); // no big holes on the log axis
    }
    expect(xs).toEqual(expect.arrayContaining([25_000, 50_000, 100_000, 150_000, 200_000]));
    expect(niceRound(83_000)).toBe(80_000);
    expect(niceRound(0)).toBe(0);
    expect(incomeSteps(50_000, 50_000)).toEqual([50_000]);
  });

  it("saving rates in steps, the maximum always included", () => {
    const rs = rateSteps(-10, 60, 5);
    expect(rs.length).toBe(15);
    expect(rs[0]).toBe(-0.1);
    expect(rs[14]).toBe(0.6);
    expect(rateSteps(0, 10, 3)).toEqual([0, 0.03, 0.06, 0.09, 0.1]);
    expect(rateSteps(-2.5, 2.5, 2.5)).toEqual([-0.025, 0, 0.025]);
    expect(rateSteps(5, 0, 1)).toEqual([]);
  });

  it("every cell once, the coarse pass (edges included) first", () => {
    const cells = gridOrder(16, 15);
    expect(cells.length).toBe(240);
    expect(new Set(cells.map((c) => `${c.col},${c.row}`)).size).toBe(240);
    const firstRest = cells.findIndex((c) => c.phase === 1);
    expect(cells.slice(firstRest).every((c) => c.phase === 1)).toBe(true);
    const coarse = cells.slice(0, firstRest);
    for (const corner of [[0, 0], [15, 0], [0, 14], [15, 14]]) expect(coarse.some((c) => c.col === corner[0] && c.row === corner[1])).toBe(true);
    expect(coarse.length).toBe(9 * 8); // cols 0,2..14,15 x rows 0,2..14
  });
});

describe("bisection and the tipping point", () => {
  it("bisect finds the smallest ok x within tol", () => {
    const { x, evaluations } = bisect((v) => v >= 0.3712, 0, 1, 1e-4);
    expect(x).toBeGreaterThanOrEqual(0.3712);
    expect(x - 0.3712).toBeLessThanOrEqual(1e-4);
    expect(evaluations).toBeLessThanOrEqual(14);
  });

  it("scanColumn: between, always, never, and non-monotonic columns", () => {
    const r = [-0.1, 0, 0.1, 0.2];
    expect(scanColumn(r, [true, true, false, false])).toEqual({ status: "between", lo: 0, hi: 0.1, nonMonotonic: false });
    expect(scanColumn(r, [false, false, false, false]).status).toBe("always");
    expect(scanColumn(r, [true, true, true, true]).status).toBe("never");
    // A debt-free cell below a debt one: the threshold is where debt stops for good.
    expect(scanColumn(r, [false, true, false, false])).toEqual({ status: "between", lo: 0, hi: 0.1, nonMonotonic: true });
    expect(scanColumn(r, [true, null, false, false])).toEqual({ status: "between", lo: -0.1, hi: 0.1, nonMonotonic: false });
  });

  it("matches the hand-computed threshold on a flat price, and doesn't depend on income without capital", () => {
    // BTC runs out at the first bill where bills so far exceed paychecks so far:
    // no debt iff for every bill k: paydays_k / 26 >= k (1 - s) / 12  =>  s* = 1 - min_k 12 p_k / (26 k).
    let minRatio = Infinity;
    for (let k = 1; k <= BILLS; k++) {
      const bill = d(`2021-${String(k + 1).padStart(2, "0")}-01`);
      const pk = paydays(BASE.switchDay, bill, "biweekly").length;
      minRatio = Math.min(minRatio, (12 * pk) / (26 * k));
    }
    const expected = 1 - minRatio;
    const rates = rateSteps(-30, 30, 5);
    for (const income of [30_000, 300_000]) {
      const t = runSensTask({ kind: "tipping", settings: NO_TAX, target: TODAY, base: BASE, incomeUsd: income, rates, debt: null, knife: true }, FLAT, cache());
      expect(t.status).toBe("between");
      expect(Math.abs(t.rate! - expected)).toBeLessThanOrEqual(0.0011);
      // Knife edge on a flat price: ±1 point of saving rate moves net worth by 2 x income/12 x 11 bills / 100.
      expect(t.knife!.perPointUsd).toBeCloseTo((income / 12) * BILLS * 0.01, 0);
    }
  });

  it("with starting capital the threshold drops, and looks below the grid when needed", () => {
    const rich = { ...BASE, startCashUsd: 1_000_000 };
    const t = runSensTask({ kind: "tipping", settings: NO_TAX, target: TODAY, base: rich, incomeUsd: 50_000, rates: [0, 0.1], debt: null, knife: false }, FLAT, cache());
    expect(t.status).toBe("always"); // $1M covers even -200% on $50k for a year
    expect(t.rate).toBeNull();
    const some = { ...BASE, startCashUsd: 20_000 };
    const u = runSensTask({ kind: "tipping", settings: NO_TAX, target: TODAY, base: some, incomeUsd: 50_000, rates: [0, 0.1], debt: null, knife: false }, FLAT, cache());
    expect(u.status).toBe("between");
    expect(u.rate!).toBeLessThan(0);
    // Hand check: no debt iff at every bill k, capital + paychecks so far >= bills so far:
    // 20000 + p_k x 50000/26 >= k x 50000/12 x (1 - s)  =>  s* = 1 - min_k 12 (20000 + p_k x 50000/26) / (50000 k).
    let m = Infinity;
    for (let k = 1; k <= BILLS; k++) {
      const pk = paydays(BASE.switchDay, d(`2021-${String(k + 1).padStart(2, "0")}-01`), "biweekly").length;
      m = Math.min(m, (12 * (20_000 + (pk * 50_000) / 26)) / (50_000 * k));
    }
    expect(Math.abs(u.rate! - (1 - m))).toBeLessThanOrEqual(0.0011);
  });
});

describe("goal solver", () => {
  const goalIncome = (y: number, s: number) => y / (PAYDAYS / 26 - (BILLS * (1 - s)) / 12);

  it("required income for ₿X and $Y matches the closed form", () => {
    const r = runSensTask({ kind: "solveIncome", settings: NO_TAX, target: TODAY, base: BASE, flow: { kind: "rate", rate: 0.2 }, goal: { kind: "btc", amount: 1 } }, FLAT, cache());
    expect(r.status).toBe("solved");
    const exact = goalIncome(10_000, 0.2);
    expect(r.value!).toBeGreaterThanOrEqual(exact - 0.01);
    expect(r.value! - exact).toBeLessThanOrEqual(Math.max(10, exact * 0.0005));
    expect(r.outcome!.btc).toBeGreaterThanOrEqual(1 - 1e-9);
    expect(r.nonMonotonic).toBe(false);
    const u = runSensTask({ kind: "solveIncome", settings: NO_TAX, target: TODAY, base: BASE, flow: { kind: "fixed", monthlyUsd: 2_000 }, goal: { kind: "usd", amount: 30_000 } }, FLAT, cache());
    // I x 27/26 - 2000 x 11 = 30000
    expect(u.value!).toBeCloseTo((52_000 * 26) / 27, -2);
  });

  it("required saving rate at an income, the inverse", () => {
    const r = runSensTask({ kind: "solveRate", settings: NO_TAX, target: TODAY, base: BASE, incomeUsd: 80_000, goal: { kind: "usd", amount: 20_000 } }, FLAT, cache());
    const exact = 1 - ((PAYDAYS / 26 - 20_000 / 80_000) * 12) / BILLS;
    expect(r.status).toBe("solved");
    expect(Math.abs(r.value! - exact)).toBeLessThanOrEqual(0.0006);
  });

  it("already reached, infeasible, and n/a", () => {
    const rich = { ...BASE, startCashUsd: 50_000 };
    const a = runSensTask({ kind: "solveIncome", settings: NO_TAX, target: TODAY, base: rich, flow: { kind: "rate", rate: 0.1 }, goal: { kind: "btc", amount: 2 } }, FLAT, cache());
    expect(a.status).toBe("already");
    expect(a.value).toBe(0);
    // Spending 150% of income: more income only makes it worse; nothing reaches ₿1.
    const b = runSensTask({ kind: "solveIncome", settings: NO_TAX, target: TODAY, base: BASE, flow: { kind: "rate", rate: -0.5 }, goal: { kind: "btc", amount: 1 } }, FLAT, cache());
    expect(b.status).toBe("infeasible");
    expect(b.best!.value).toBe(0);
    const c = runSensTask({ kind: "solveRate", settings: NO_TAX, target: TODAY, base: BASE, incomeUsd: 10_000, goal: { kind: "btc", amount: 5 } }, FLAT, cache());
    expect(c.status).toBe("infeasible");
    expect(c.best!.value).toBe(1); // saving everything gets closest
    const n = runSensTask({ kind: "solveRate", settings: NO_TAX, target: d("2021-03-01"), base: { ...BASE, switchDay: d("2021-06-01") }, incomeUsd: 10_000, goal: { kind: "btc", amount: 1 } }, FLAT, cache());
    expect(n.status).toBe("n/a");
  });

  it("non-monotonic outcomes: the first crossing, flagged", () => {
    // Up, down below the goal, up again.
    const shape = (x: number) => (x < 50 ? x : x < 80 ? 100 - x : x - 60);
    const f = (x: number): Outcome => ({ netWorthUsd: shape(x), btc: 0, btcUsd: 1, dollarsUsd: 0, ranOutDay: null, method: "fifo" });
    const r = solveGoal(f, { kind: "usd", amount: 30 }, [0, 20, 40, 60, 80, 100], () => 0.01);
    expect(r.status).toBe("solved");
    expect(r.value!).toBeCloseTo(30, 1);
    expect(r.nonMonotonic).toBe(true);
    // Coarse samples miss the dip: the crossing is bisected inside [20, 60].
    const g = solveGoal(f, { kind: "usd", amount: 35 }, [0, 20, 60, 100], () => 0.01);
    expect(g.value!).toBeCloseTo(35, 1);
    expect(solveGoal(f, { kind: "usd", amount: 45 }, [0, 20, 60, 100], () => 0.01).status).toBe("infeasible");
  });
});

describe("entry points", () => {
  // Synthetic history 2015-07-20 .. 2026-10-08 at $100 with known extremes.
  const from = d("2015-07-20");
  const to = d("2026-10-08");
  const spikes: Record<string, number> = { "2017-12-17": 1_000, "2018-12-15": 1, "2021-11-08": 2_000, "2022-11-21": 0.5 };
  const closes: DailyClose[] = [];
  for (let day = from; day <= to; day++) closes.push([day, spikes[isoFromDay(day)] ?? 100]);
  const prices = createPriceLookup(closes);

  it("finds peaks and bottoms from the data, in order, with today last", () => {
    const eps = entryPoints(prices);
    expect(eps.map((e) => e.id)).toEqual(["2016", "peak2017", "bottom2018", "2020", "peak2021", "bottom2022", "2024", "today"]);
    const iso = Object.fromEntries(eps.map((e) => [e.id, isoFromDay(e.day)]));
    expect(iso.peak2017).toBe("2017-12-17");
    expect(iso.bottom2018).toBe("2018-12-15");
    expect(iso.peak2021).toBe("2021-11-08");
    expect(iso.bottom2022).toBe("2022-11-21");
    expect(iso.today).toBe("2026-10-08");
    expect(extremeDay(prices, d("2010-01-01"), d("2010-12-31"), "max")).toBeNull();
  });

  it("skips entry points outside a short history, and lists monthly switch dates", () => {
    const short = createPriceLookup(closes.filter(([day]) => day >= d("2019-06-01")));
    expect(entryPoints(short).map((e) => e.id)).toEqual(["2020", "peak2021", "bottom2022", "2024", "today"]);
    const months = monthlySwitchDays(short, d("2019-12-15"));
    expect(months.map(isoFromDay)).toEqual(["2019-06-01", "2019-07-01", "2019-08-01", "2019-09-01", "2019-10-01", "2019-11-01", "2019-12-01"]);
  });
});

describe("analysis options and links", () => {
  it("round-trips through the hash, keeping only changes", () => {
    expect(encodeAnalysis(DEFAULT_ANALYSIS)).toBe("1.e30");
    const o = { ...DEFAULT_ANALYSIS, metric: "sats" as const, vsDollars: true, target: 2030, goalAmount: "2.5", entry: "peak2021" };
    expect(decodeAnalysis(encodeAnalysis(o))).toEqual(o);
    const form = { ...DEFAULT_FORM, income: "60000", switchDate: "2021-01-01" };
    const back = analysisFromHash(analysisHash(form, DEFAULT_SETTINGS_VALUES, o));
    expect(back.options).toEqual(o);
    expect(back.lab?.form?.income).toBe("60000");
    expect(decodeAnalysis("garbage")).toBeNull();
  });

  it("sanitizes untrusted values", () => {
    const s = sanitizeAnalysis({ metric: "evil", target: 1800, rateStep: "7", entry: "<script>", goalKind: "usd", goalYear: 2040, incomeMin: "x".repeat(100) });
    expect(s.metric).toBe("usd");
    expect(s.target).toBe("today");
    expect(s.rateStep).toBe("5");
    expect(s.entry).toBe("");
    expect(s.goalKind).toBe("usd");
    expect(s.goalYear).toBe(2040);
    expect(s.incomeMin).toBe(DEFAULT_ANALYSIS.incomeMin);
  });

  it("validates typed ranges and goals", () => {
    expect(parseAnalysis(DEFAULT_ANALYSIS).errors).toEqual({});
    const { parsed } = parseAnalysis(DEFAULT_ANALYSIS);
    expect([parsed.incomeMin, parsed.incomeMax, parsed.rateMin, parsed.rateMax, parsed.rateStep]).toEqual([20_000, 300_000, -10, 60, 5]);
    expect(parseAnalysis({ ...DEFAULT_ANALYSIS, incomeMin: "400000" }).errors.income).toBeTruthy();
    expect(parseAnalysis({ ...DEFAULT_ANALYSIS, rateMin: "-200", rateMax: "100", rateStep: "1" }).errors.rate).toMatch(/60 rows/);
    expect(parseAnalysis({ ...DEFAULT_ANALYSIS, goalAmount: "0" }).errors.goalAmount).toBeTruthy();
    expect(parseAnalysis({ ...DEFAULT_ANALYSIS, goalFlow: "fixed", goalExpenses: "abc" }).errors.goalExpenses).toBeTruthy();
    expect(targetYears(d("2026-10-08"))[0]).toBe(2026);
    expect(targetYears(d("2026-10-08")).at(-1)).toBe(2055); // Dec 31, 2056 would need 31 projection years
  });

  it("builds a calculator link with the cell's income, saving rate, clamped switch date and horizon", () => {
    const href = calculatorHref(
      { ...DEFAULT_FORM, capital: "5000" },
      DEFAULT_SETTINGS_VALUES,
      { incomeUsd: 60_000, ratePct: 12.5, switchDay: d("2026-10-08") },
      { maxSwitchDay: d("2026-09-08"), today: d("2026-10-08"), targetDay: d("2040-12-31") },
    );
    expect(href.startsWith("/standard/projections#lab=1.")).toBe(true); // a 2040 target: the Projections view
    const p = shareFromHash(href.slice("/standard/projections".length))!;
    expect(p.form).toMatchObject({ income: "60000", expenseMode: "rate", savingRate: "12.5", switchDate: "2026-09-08", capital: "5000", perYear: false, preset: "" });
    expect(p.settings.horizon).toBe("15");
    const fixedHref = calculatorHref(DEFAULT_FORM, DEFAULT_SETTINGS_VALUES, { incomeUsd: 50_000, ratePct: null, monthlyExpensesUsd: 2500, switchDay: d("2021-01-01") }, { maxSwitchDay: d("2026-09-08"), today: d("2026-10-08"), targetDay: d("2026-10-08") });
    expect(fixedHref.startsWith("/standard#lab=1.")).toBe(true); // today: the History view
    const fixed = shareFromHash(fixedHref.slice("/standard".length))!;
    expect(fixed.form).toMatchObject({ expenseMode: "fixed", expenses: "2500", switchDate: "2021-01-01" });
    expect(fixed.settings.horizon).toBe("10");
  });
});
