import { describe, expect, it } from "vitest";
import { addMonths, holdSteps, loanPayment, monthRange, planFetch, splice, weightedSum } from "./goodsMath";
import { parseFredCsv } from "./sources/fred";
import { parseBigMacCsv } from "./sources/economist";
import { findPinkSheetUrl, pinkSheetColumn } from "./sources/worldbank";
import { monthlyValues, yearWindows } from "./sources/bls";

describe("months", () => {
  it("adds months across years", () => {
    expect(addMonths("2015-11-01", 3)).toBe("2016-02-01");
    expect(addMonths("2016-02-01", -2)).toBe("2015-12-01");
  });
  it("lists a range", () => {
    expect(monthRange("2015-07-20", "2015-09-01")).toEqual(["2015-07-01", "2015-08-01", "2015-09-01"]);
  });
});

describe("holdSteps", () => {
  const quarterly = [
    { date: "2015-04-01", value: 1 },
    { date: "2015-07-01", value: 2 },
    { date: "2015-10-01", value: 3 },
  ];
  it("holds each quarter for its three months, the newest only for its own quarter", () => {
    const out = holdSteps(quarterly, 3, { from: "2015-06-01", until: "2016-06-01" });
    expect(out.map((v) => `${v.month.slice(0, 7)}=${v.value}`)).toEqual([
      "2015-06=1", "2015-07=2", "2015-08=2", "2015-09=2", "2015-10=3", "2015-11=3", "2015-12=3",
    ]);
  });
  it("never goes past `until`", () => {
    expect(holdSteps(quarterly, 3, { from: "2015-01-01", until: "2015-10-01" }).at(-1)).toEqual({ month: "2015-10-01", value: 3 });
  });
  it("holds a survey price until the next survey or `until`", () => {
    const surveys = [
      { date: "2025-07-01", value: 6.01 },
      { date: "2026-01-01", value: 6.12 },
      { date: "2026-07-01", value: 6.22 },
    ];
    const out = holdSteps(surveys, 6, { from: "2025-01-01", until: "2026-10-01", holdLatest: true });
    expect(out.length).toBe(16);
    expect(out.find((v) => v.month === "2025-12-01")?.value).toBe(6.01);
    expect(out.at(-1)).toEqual({ month: "2026-10-01", value: 6.22 });
  });
  it("holds annual figures for twelve months", () => {
    const out = holdSteps([{ date: "2024-01-01", value: 80_000 }], 12, { from: "2015-07-01", until: "2026-10-01" });
    expect(out.length).toBe(12);
    expect(out.at(-1)?.month).toBe("2024-12-01");
  });
});

describe("splice", () => {
  it("rescales the older series to the first month of the newer one", () => {
    const main = [
      { month: "2019-12-01", value: 100 },
      { month: "2020-01-01", value: 98 },
    ];
    const older = [
      { month: "2019-10-01", value: 40 },
      { month: "2019-11-01", value: 45 },
      { month: "2019-12-01", value: 50 },
      { month: "2020-01-01", value: 51 },
    ];
    expect(splice(main, older)).toEqual([
      { month: "2019-10-01", value: 80 },
      { month: "2019-11-01", value: 90 },
      ...main,
    ]);
  });
  it("leaves the series alone without an overlap", () => {
    const main = [{ month: "2020-01-01", value: 1 }];
    expect(splice(main, [{ month: "2019-01-01", value: 2 }])).toBe(main);
  });
});

describe("loanPayment", () => {
  it("matches the standard amortization formula", () => {
    // $240,000 at 4% for 30 years: $1,145.80 a month.
    expect(loanPayment(240_000, 4, 30)).toBeCloseTo(1145.8, 1);
    expect(loanPayment(1200, 0, 1)).toBe(100);
  });
});

describe("weightedSum", () => {
  it("adds quantity × price, only in months where every component exists", () => {
    const prices = new Map([
      ["eggs", new Map([["2025-09-01", 3], ["2025-10-01", 4], ["2025-11-01", 5]])],
      ["gasoline", new Map([["2025-09-01", 2], ["2025-11-01", 3]])],
    ]);
    expect(weightedSum(prices, { eggs: 2, gasoline: 10 })).toEqual([
      { month: "2025-09-01", value: 26 },
      { month: "2025-11-01", value: 40 },
    ]);
  });
});

describe("planFetch", () => {
  const now = new Date("2026-10-09T12:00:00Z");
  const h = (hours: number) => new Date(now.getTime() - hours * 3_600_000);
  const base = { force: false, coverage: "2015-07-01|A,B", wanted: "2015-07-01|A,B", now, minHours: 23, retryHours: 3 };
  it("fetches the full history when the coverage marker is missing or different", () => {
    expect(planFetch({ ...base, coverage: null, lastSuccess: null, lastAttempt: null })).toBe("full");
    // An install that synced an hour ago, but only since 2020 (no marker yet): heal now.
    expect(planFetch({ ...base, coverage: null, lastSuccess: h(1), lastAttempt: h(1) })).toBe("full");
    // A new series in the catalog.
    expect(planFetch({ ...base, wanted: "2015-07-01|A,B,C", lastSuccess: h(1), lastAttempt: h(1) })).toBe("full");
  });
  it("refreshes recent years once a day", () => {
    expect(planFetch({ ...base, lastSuccess: h(1), lastAttempt: h(1) })).toBeNull();
    expect(planFetch({ ...base, lastSuccess: h(24), lastAttempt: h(24) })).toBe("recent");
  });
  it("waits after a failure instead of retrying every hour", () => {
    expect(planFetch({ ...base, coverage: null, lastSuccess: null, lastAttempt: h(1) })).toBeNull();
    expect(planFetch({ ...base, coverage: null, lastSuccess: null, lastAttempt: h(4) })).toBe("full");
    expect(planFetch({ ...base, lastSuccess: h(30), lastAttempt: h(2) })).toBeNull();
  });
  it("forces a full fetch on request", () => {
    expect(planFetch({ ...base, force: true, lastSuccess: h(1), lastAttempt: h(0.1) })).toBe("full");
  });
});

describe("source parsers", () => {
  it("BLS: windows within the per-request year limit", () => {
    expect(yearWindows(2015, 2026, 20)).toEqual([[2015, 2026]]);
    expect(yearWindows(2015, 2026, 10)).toEqual([[2015, 2024], [2025, 2026]]);
  });
  it("BLS: keeps months, skips annual averages and unpublished months", () => {
    const data = [
      { year: "2025", period: "M10", value: "-" },
      { year: "2025", period: "M09", value: "3.488" },
      { year: "2025", period: "M13", value: "4.1" },
    ];
    expect(monthlyValues(data)).toEqual([{ month: "2025-09-01", value: 3.488 }]);
  });
  it("FRED CSV", () => {
    expect(parseFredCsv("observation_date,MSPUS\n2015-04-01,289200\n2015-07-01,.\n2015-01-01,294000\n")).toEqual([
      { date: "2015-01-01", value: 294000 },
      { date: "2015-04-01", value: 289200 },
    ]);
  });
  it("Big Mac CSV: U.S. rows only", () => {
    const csv = "date,iso_a3,currency_code,name,local_price,dollar_ex\n2015-07-01,USA,USD,United States,4.79,1\n2015-07-01,CAN,CAD,Canada,5.85,1.25\n";
    expect(parseBigMacCsv(csv)).toEqual([{ date: "2015-07-01", value: 4.79 }]);
  });
  it("World Bank Pink Sheet: link and gold column", () => {
    expect(findPinkSheetUrl('<a href="https://thedocs.worldbank.org/en/doc/abc/related/CMO-Historical-Data-Monthly.xlsx">')).toBe(
      "https://thedocs.worldbank.org/en/doc/abc/related/CMO-Historical-Data-Monthly.xlsx",
    );
    const rows = [["World Bank"], [null, "Crude oil", "Gold ($/troy oz)"], ["2015M06", 60, 1181.5], ["2015M07", 55, 1128.31], ["2015M08", 50, "…"]];
    expect(pinkSheetColumn(rows, "Gold", "2015-07-01")).toEqual([{ month: "2015-07-01", value: 1128.31 }]);
  });
});
