/**
 * The assumed BTC price path of the projection lab: scenarios, the
 * adjustable cycle, stress shocks and typed overrides (anchors).
 * Run with:  npm test
 */
import { describe, expect, it } from "vitest";
import { dayFromIso, isoFromDay } from "./days";
import { createPriceLookup } from "./prices";
import {
  assumedPriceRows,
  buildPricePath,
  cycleMultiple,
  DEFAULT_CYCLE,
  nextPeakAfter,
  type PathSpec,
  peakDayInYear,
  projectionEndDay,
  projectionYears,
  yearEndDay,
} from "./projection";
import type { DailyClose } from "./types";

const d = (iso: string) => dayFromIso(iso)!;
const today = d("2026-10-08");
const P0 = 100_000;
const end = projectionEndDay(today, 10); // 2036-10-08
const base: PathSpec = { scenario: "base", cagr: 0.25, cycle: DEFAULT_CYCLE, shock: null, overrides: {} };
const close = (a: number, b: number, rel = 1e-9) => expect(Math.abs(a / b - 1)).toBeLessThan(rel);

describe("year rows", () => {
  it("has one row per year-end after today, the last one at the projection's end", () => {
    expect(projectionYears(today, end)).toEqual([2026, 2027, 2028, 2029, 2030, 2031, 2032, 2033, 2034, 2035, 2036]);
    expect(isoFromDay(yearEndDay(2026, end))).toBe("2026-12-31");
    expect(isoFromDay(yearEndDay(2036, end))).toBe("2036-10-08");
    // Today = Dec 31: this year has no future row.
    expect(projectionYears(d("2026-12-31"), d("2028-12-31"))).toEqual([2027, 2028]);
  });

  it("shows each year's price and its change vs the previous row (the first vs today)", () => {
    const rows = assumedPriceRows(base, today, P0, end);
    close(rows[1].priceUsd / rows[0].priceUsd, 1.25 ** ((rows[1].day - rows[0].day) / 365.25));
    close(rows[0].change + 1, rows[0].priceUsd / P0);
    expect(rows.every((r) => !r.overridden && r.priceUsd === r.generatedUsd)).toBe(true);
  });
});

describe("overrides (typed prices are anchors)", () => {
  it("passes exactly through each override and is log-linear between anchors", () => {
    const spec = { ...base, overrides: { 2028: 150_000, 2031: 600_000 } };
    const path = buildPricePath(spec, today, P0, end);
    const a = yearEndDay(2028, end);
    const b = yearEndDay(2031, end);
    close(path(a), 150_000);
    close(path(b), 600_000);
    // Halfway between the anchors (in days) = the geometric mean.
    const mid = (a + b) / 2;
    close(path(mid), Math.sqrt(150_000 * 600_000), 1e-6);
    // From today to the first anchor too: log-linear from today's price.
    close(path((today + a) / 2), Math.sqrt(P0 * 150_000), 1e-6);
  });

  it("continues at the scenario's growth after the last anchor", () => {
    const path = buildPricePath({ ...base, overrides: { 2028: 50_000 } }, today, P0, end);
    const a = yearEndDay(2028, end);
    close(path(a + 365.25) / path(a), 1.25, 1e-6);
    close(path(end), 50_000 * 1.25 ** ((end - a) / 365.25), 1e-6);
  });

  it("marks overridden rows and keeps the generated value for 'reset row'", () => {
    const rows = assumedPriceRows({ ...base, overrides: { 2027: 80_000 } }, today, P0, end);
    const r = rows.find((x) => x.year === 2027)!;
    expect(r.overridden).toBe(true);
    close(r.priceUsd, 80_000);
    close(r.generatedUsd, P0 * 1.25 ** ((r.day - today) / 365.25));
    expect(rows.filter((x) => x.overridden).map((x) => x.year)).toEqual([2027]);
  });

  it("ignores overrides outside the projection, and non-positive ones", () => {
    const path = buildPricePath({ ...base, overrides: { 2040: 1, 2027: 0 } }, today, P0, end);
    const plain = buildPricePath(base, today, P0, end);
    close(path(end), plain(end));
  });

  it("bends the cycle scenario through anchors but keeps its shape after them", () => {
    const spec: PathSpec = { ...base, scenario: "cycle", cagr: 0.2, overrides: { 2027: 120_000 } };
    const path = buildPricePath(spec, today, P0, end);
    const plain = buildPricePath({ ...spec, overrides: {} }, today, P0, end);
    const a = yearEndDay(2027, end);
    close(path(a), 120_000);
    const k = 120_000 / plain(a);
    close(path(a + 900), plain(a + 900) * k, 1e-9);
  });
});

describe("cycle shape", () => {
  it("defaults to the halving schedule: 1.8x at the Sep 2029 peak, 0.6x a year later", () => {
    const peak = nextPeakAfter(today);
    expect(isoFromDay(Math.floor(peak))).toBe("2029-09-13");
    close(cycleMultiple(peak), 1.8, 1e-6);
    close(cycleMultiple(peak + 0.27 * 1461), 1.8 * (1 - 0.667), 1e-6);
  });

  it("follows the chosen peak, drawdown, length and phase", () => {
    const cycle = { peakMultiple: 3, drawdown: 0.8, lengthYears: 5, peakDay: peakDayInYear(2028) };
    expect(isoFromDay(nextPeakAfter(today, cycle))).toBe("2028-09-13");
    close(cycleMultiple(peakDayInYear(2028), cycle), 3, 1e-9);
    const len = 5 * 365.25;
    close(cycleMultiple(peakDayInYear(2028) + 0.27 * len, cycle), 0.6, 1e-9);
    close(cycleMultiple(peakDayInYear(2028) + len, cycle), 3, 1e-6);
  });
});

describe("stress shocks", () => {
  it("drop: a log-linear fall to -80% over 12 months, then the scenario's growth", () => {
    const path = buildPricePath({ ...base, shock: { kind: "drop", pct: -80, months: 12 } }, today, P0, end);
    const after = today + Math.round(365.25);
    close(path(after), 20_000, 1e-9);
    close(path(today + Math.round(365.25) / 2), Math.sqrt(P0 * 20_000), 1e-3);
    close(path(after + 365.25) / path(after), 1.25, 1e-6);
  });

  it("flat: today's price for 5 years, then growth", () => {
    const path = buildPricePath({ ...base, shock: { kind: "flat", years: 5 } }, today, P0, end);
    close(path(today + 1000), P0);
    close(path(today + 1826 + 365.25) / path(today + 1826), 1.25, 1e-6);
  });

  it("replay: history's day-by-day moves from today (repeat 2022), then the scenario", () => {
    const closes: DailyClose[] = [];
    for (let day = d("2021-01-01"); day <= today; day++) closes.push([day, day < d("2021-11-08") ? 60_000 : 60_000 * Math.exp(-(day - d("2021-11-08")) / 300)]);
    const history = createPriceLookup(closes);
    const shock = { kind: "replay", from: "2021-11-08", to: "2022-12-31" } as const;
    const path = buildPricePath({ ...base, shock }, today, P0, end, history);
    const len = d("2022-12-31") - d("2021-11-08");
    close(path(today + 100), P0 * Math.exp(-100 / 300));
    close(path(today + len), P0 * Math.exp(-len / 300));
    close(path(today + len + 365.25) / path(today + len), 1.25, 1e-6);
    // Without the history it can't replay: the plain scenario.
    close(buildPricePath({ ...base, shock }, today, P0, end)(end), buildPricePath(base, today, P0, end)(end));
  });

  it("overrides still win on top of a shock", () => {
    const path = buildPricePath({ ...base, shock: { kind: "drop", pct: -80, months: 12 }, overrides: { 2029: 90_000 } }, today, P0, end);
    close(path(yearEndDay(2029, end)), 90_000);
  });
});
