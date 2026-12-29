import { describe, expect, it } from "vitest";
import { formatSatsOrBtc, type GoodsLatest, highlight, itemQuantity, minimumWageHours, missingMonths, sinceLabel, startsLate, startsNote } from "./goods";

const item = (over: Partial<GoodsLatest>): GoodsLatest => ({
  slug: "eggs",
  name: "Eggs",
  category: "food",
  unit: "dozen",
  kind: "price",
  source: "BLS",
  seriesId: "APU0000708111",
  sourceUrl: null,
  description: "",
  baseMonth: null,
  baseUsd: null,
  baseSourceUrl: null,
  historyNote: null,
  frequency: "monthly",
  month: "2026-08-01",
  usd: 3,
  sats: 4_000,
  btcUsd: 75_000,
  change1ySats: null,
  change5ySats: null,
  change10ySats: null,
  change1yUsd: null,
  change5yUsd: null,
  change10yUsd: null,
  firstMonth: "2015-07-01",
  firstUsd: 2.5,
  firstSats: 900_000,
  changeStartSats: null,
  changeStartUsd: null,
  ...over,
});

describe("goods helpers", () => {
  it("formats big sats amounts as BTC", () => {
    expect(formatSatsOrBtc(4_000)).toBe("4,000 sats");
    expect(formatSatsOrBtc(110_300_000_000)).toBe("₿1,103");
    expect(formatSatsOrBtc(590_000_000)).toBe("₿5.9");
    expect(formatSatsOrBtc(2_589_000)).toBe("₿0.0259");
  });
  it("builds a 2015-vs-today highlight in sats and dollars", () => {
    const h = highlight(item({}))!;
    expect(h.subject).toBe("A dozen eggs");
    expect(h.sats).toBe("cost 900,000 sats in Jul 2015 and 4,000 sats in Aug 2026 (-99.56% in sats)");
    expect(h.usd).toBe("In dollars: $2.50 → $3.00 (+20.00%)");
    expect(highlight(item({ firstSats: null }))).toBeNull();
  });
  it("flags items that start after the chosen month and recomputes from their own first month", () => {
    const late = item({ firstMonth: "2019-11-01", firstUsd: 6.99, firstSats: 100_000 });
    expect(startsLate(late)).toBe(true); // default July 2015
    expect(startsLate(late, "2019-11")).toBe(false);
    expect(startsLate(late, "2021-01")).toBe(false); // starts before the chosen month: not late
    expect(startsNote(late, "2020-03")).toBeNull();
    expect(startsNote(late, "2017-02")).toBe("starts Nov 2019");
    const h = highlight(late, "2015-07")!;
    expect(h.note).toBe("starts Nov 2019");
    expect(h.sats).toContain("in Nov 2019");
    expect(h.changeSats).toBeCloseTo(4_000 / 100_000 - 1, 10);
    expect(highlight(item({}))!.note).toBeNull();
    expect(highlight(item({ firstMonth: "2026-08-01" }))).toBeNull(); // nothing to compare
    expect(sinceLabel("2020-03")).toBe("Since Mar 2020");
    expect(sinceLabel()).toBe("Since Jul 2015");
  });
  it("says 'was worth' for wages and income", () => {
    expect(highlight(item({ slug: "min-wage-hour", category: "benchmarks", unit: "hour" }))!.sats.startsWith("was worth")).toBe(true);
  });
  it("lists missing months as ranges", () => {
    expect(missingMonths(["2018-05-01", "2018-09-01", "2018-10-01", "2025-09-01", "2025-11-01"])).toEqual([
      ["2018-06-01", "2018-08-01"],
      ["2018-11-01", "2025-08-01"],
      ["2025-10-01", "2025-10-01"],
    ]);
    expect(missingMonths(["2015-07-01", "2015-08-01"])).toEqual([]);
  });
  it("knows late starters, quantities and work hours", () => {
    expect(startsLate(item({ firstMonth: "2019-11-01" }))).toBe(true);
    expect(startsLate(item({}))).toBe(false);
    expect(itemQuantity(item({ unit: "year", kind: "index" }))).toBe("per year");
    expect(itemQuantity(item({ unit: "month", kind: "price" }))).toBe("per month");
    expect(minimumWageHours(14.5)).toBe(2);
  });
});
