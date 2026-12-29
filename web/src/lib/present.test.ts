import { describe, expect, it } from "vitest";
import { btcAnomaly, closeJumps, drawdowns, formatSatUsd, satsPerDollar, shareLabel, usdPerSat } from "./present";

describe("sats math", () => {
  it("converts a price to sats per dollar", () => {
    expect(satsPerDollar(100_000)).toBeCloseTo(1000, 9);
    expect(usdPerSat(100_000)).toBeCloseTo(0.001, 12);
    expect(satsPerDollar(0)).toBeNull();
    expect(satsPerDollar(NaN)).toBeNull();
  });
  it("formats one sat", () => {
    expect(formatSatUsd(0.00081234)).toBe("$0.00081");
    expect(formatSatUsd(0.0123)).toBe("$0.012");
  });
});

describe("btcAnomaly", () => {
  const days = (xs: number[]) => xs.map((x, i) => [i, x] as [number, number]);
  it("accepts a normal series", () => {
    expect(btcAnomaly(days([80_000, 81_000, 79_000, 80_500, 82_000, 81_000, 80_000, 81_500]))).toBeNull();
  });
  it("rejects the ETF price", () => {
    expect(btcAnomaly(days([80_000, 81_000, 79_000, 80_500, 82_000, 81_000, 80_000, 36.12]))).toMatch(/far from/);
  });
  it("rejects empty and non-positive", () => {
    expect(btcAnomaly([])).toBeTruthy();
    expect(btcAnomaly(days([1, 2, 0]))).toBeTruthy();
  });
});

describe("closeJumps", () => {
  it("flags overnight crashes in the data", () => {
    const j = closeJumps([[1, 100], [2, 101], [3, 0.4], [4, 100]]);
    expect(j.map((x) => x.day)).toEqual([3, 4]);
    expect(closeJumps([[1, 100], [2, 130], [3, 90]])).toEqual([]);
    // a real -39% day (2020-03-12) is not a data error
    expect(closeJumps([[1, 7938.05], [2, 4857.1]])).toEqual([]);
  });
});

describe("drawdowns", () => {
  it("finds peak to trough and recovery", () => {
    const closes: [number, number][] = [[1, 10], [2, 20], [3, 5], [4, 8], [5, 25], [6, 12], [7, 13]];
    const d = drawdowns(closes, 0.3);
    expect(d).toHaveLength(2);
    expect(d[0].drop).toBeCloseTo(-0.75, 9);
    expect(d[0].peakDay).toBe(2);
    expect(d[0].troughDay).toBe(3);
    expect(d[0].recoveredDay).toBe(5);
    expect(d[1].drop).toBeCloseTo(12 / 25 - 1, 9);
    expect(d[1].recoveredDay).toBeNull();
  });
  it("ignores shallow dips", () => {
    expect(drawdowns([[1, 10], [2, 9], [3, 11]], 0.3)).toEqual([]);
    expect(drawdowns([], 0.3)).toEqual([]);
  });
});

describe("shareLabel", () => {
  it("rounds to a whole percent and shows a dash without data", () => {
    expect(shareLabel(1, 4)).toBe("25%");
    expect(shareLabel(0, 0)).toBe("–");
  });
});
