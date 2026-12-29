import { describe, expect, it } from "vitest";
import {
  changeFrom,
  DEFAULT_FROM,
  fromBounds,
  fromDate,
  fromLabel,
  fromShort,
  monthsInYear,
  pageQuery,
  parseFrom,
  shiftYm,
  yearsIn,
} from "./startDate";

const NOW = new Date("2026-10-09T16:10:00Z");
const B = fromBounds(NOW);

describe("start date bounds", () => {
  it("max is the latest full month minus one", () => {
    expect(B).toEqual({ min: "2015-07", max: "2026-08" });
    expect(fromBounds(new Date("2026-01-15T00:00:00Z")).max).toBe("2025-11"); // year rollover
    expect(fromBounds(new Date("2015-09-01T00:00:00Z"))).toEqual({ min: "2015-07", max: "2015-07" }); // never below min
  });
  it("shifts months across years", () => {
    expect(shiftYm("2026-01", -2)).toBe("2025-11");
    expect(shiftYm("2025-12", 1)).toBe("2026-01");
  });
  it("lists the choosable years and months", () => {
    expect(yearsIn(B)).toEqual([2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026]);
    expect(monthsInYear(2015, B)).toEqual([7, 8, 9, 10, 11, 12]);
    expect(monthsInYear(2020, B)).toHaveLength(12);
    expect(monthsInYear(2026, B)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
});

describe("parseFrom", () => {
  it("accepts YYYY-MM and YYYY-MM-01", () => {
    expect(parseFrom("2020-03", B)).toBe("2020-03");
    expect(parseFrom("2024-01-01", B)).toBe("2024-01");
    expect(parseFrom(["2022-05", "2020-01"], B)).toBe("2022-05");
  });
  it("falls back to the default for anything invalid", () => {
    for (const bad of [undefined, null, "", "abc", "2020", "2020-13", "2020-00", "2020-3", "20-03", "2020-03-15", "2020/03", " 2020-03", "2020-03\n", "NaN-NaN", "9999-99"]) {
      expect(parseFrom(bad as string | null | undefined, B)).toBe(DEFAULT_FROM);
    }
  });
  it("clamps real months outside the bounds", () => {
    expect(parseFrom("2010-01", B)).toBe("2015-07");
    expect(parseFrom("2015-06", B)).toBe("2015-07");
    expect(parseFrom("2026-09", B)).toBe("2026-08");
    expect(parseFrom("2099-12", B)).toBe("2026-08");
    expect(parseFrom("2026-08", B)).toBe("2026-08");
  });
});

describe("labels and queries", () => {
  it("formats months", () => {
    expect(fromLabel("2020-03")).toBe("March 2020");
    expect(fromShort("2024-01")).toBe("Jan 2024");
    expect(fromDate("2020-03")).toBe("2020-03-01");
  });
  it("only puts a non-default month in links", () => {
    expect(pageQuery({ from: DEFAULT_FROM })).toBe("");
    expect(pageQuery({ from: "2020-03" })).toBe("?from=2020-03");
    expect(pageQuery({ loc: "ca", from: "2020-03" })).toBe("?loc=ca&from=2020-03");
    expect(pageQuery({ loc: "ca" })).toBe("?loc=ca");
  });
});

describe("changeFrom", () => {
  it("is the ratio change, or null without a base", () => {
    expect(changeFrom(100, 150)).toBeCloseTo(0.5);
    expect(changeFrom(200, 50)).toBeCloseTo(-0.75);
    expect(changeFrom(0, 5)).toBeNull();
    expect(changeFrom(null, 5)).toBeNull();
    expect(changeFrom(5, undefined)).toBeNull();
    expect(changeFrom(NaN, 5)).toBeNull();
  });
});
