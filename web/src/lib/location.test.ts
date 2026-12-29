import { describe, expect, it } from "vitest";
import type { GoodsLatest } from "./goods";
import {
  areaSeriesId,
  covers,
  findLocation,
  type LocalData,
  localHistory,
  localizeItems,
  localSeries,
  LOCATIONS,
  methodFor,
  neededSlugs,
  rppFor,
  sanitizeLocationId,
  summarize,
} from "./location";
import { RPP_YEARS } from "./locationData";

const months = (from: string, n: number) => {
  const out: string[] = [];
  const d = new Date(`${from}T00:00:00Z`);
  for (let i = 0; i < n; i++) {
    out.push(d.toISOString().slice(0, 10));
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return out;
};
const ALL = months("2015-07-01", 132); // Jul 2015 .. Jun 2026
const flat = (v: number, ms = ALL) => new Map(ms.map((m) => [m, v]));

function data(over: Partial<LocalData> = {}): LocalData {
  return {
    national: new Map([
      ["eggs", flat(2)],
      ["milk", flat(4)],
      ["ground-beef", flat(5)],
      ["chicken", flat(2)],
      ["bread", flat(2)],
      ["bananas", flat(0.6)],
      ["gasoline", flat(3)],
      ["electricity", flat(0.16)],
      ["rent", flat(1000)],
      ["netflix", flat(10)],
      ["sp500", flat(4000)],
    ]),
    area: new Map(),
    btc: flat(50_000),
    ...over,
  };
}

const sf = findLocation("san-francisco")!;
const ms = findLocation("ms")!;

describe("locations", () => {
  it("has the 50 states, DC and metro areas, each with BEA parities for every year", () => {
    expect(LOCATIONS.filter((l) => l.kind === "state")).toHaveLength(51);
    expect(LOCATIONS.filter((l) => l.kind === "metro").length).toBeGreaterThanOrEqual(30);
    for (const l of LOCATIONS) for (const cat of ["all", "goods", "housing", "utilities", "other"] as const) {
      expect(l.rpp[cat]).toHaveLength(RPP_YEARS.length);
      for (const v of l.rpp[cat]) expect(v).toBeGreaterThan(40);
    }
    expect(new Set(LOCATIONS.map((l) => l.id)).size).toBe(LOCATIONS.length);
  });

  it("sanitizes ids (unknown -> U.S. average)", () => {
    expect(sanitizeLocationId("CA")).toBe("ca");
    expect(sanitizeLocationId("san-francisco")).toBe("san-francisco");
    expect(sanitizeLocationId("atlantis")).toBe("us");
    expect(sanitizeLocationId(42)).toBe("us");
    expect(findLocation("us")).toBeNull();
  });

  it("uses each year's parity, the last one for later months", () => {
    expect(rppFor(ms, "housing", "2016-05-01")).toBe(ms.rpp.housing[1]);
    expect(rppFor(ms, "housing", "2026-01-01")).toBe(ms.rpp.housing[RPP_YEARS.length - 1]);
    expect(rppFor(ms, "housing", "2010-01-01")).toBe(ms.rpp.housing[0]);
  });
});

describe("localSeries", () => {
  it("prefers the BLS metro series when it covers the history, then the region, then a BEA estimate", () => {
    const metro = flat(4.5);
    const region = flat(3.8);
    let d = data({ area: new Map([["gasoline", new Map([["S49B", metro], ["0400", region]])]]) });
    let r = localSeries("gasoline", sf, d);
    expect(r.info).toMatchObject({ kind: "area", area: "S49B", estimate: false });
    expect(r.values.get("2020-01-01")).toBe(4.5);

    // The metro series starts in 2018: not the whole history -> the West region.
    d = data({ area: new Map([["gasoline", new Map([["S49B", flat(4.5, ALL.slice(30))], ["0400", region]])]]) });
    r = localSeries("gasoline", sf, d);
    expect(r.info).toMatchObject({ kind: "area", area: "0400" });
    expect(r.values.get("2020-01-01")).toBe(3.8);

    // No area data at all (e.g. before the worker fetched it): national x goods parity.
    r = localSeries("gasoline", sf, data());
    expect(r.info).toMatchObject({ kind: "rpp", estimate: true });
    expect(r.values.get("2016-03-01")).toBeCloseTo((3 * sf.rpp.goods[1]) / 100, 10);
  });

  it("puts states in their Census region (Mississippi -> South)", () => {
    const d = data({ area: new Map([["eggs", new Map([["0300", flat(1.9)]])]]) });
    const r = localSeries("eggs", ms, d);
    expect(r.info).toMatchObject({ kind: "area", area: "0300", label: "BLS South" });
  });

  it("scales rent by the housing parity, year by year", () => {
    const r = localSeries("rent", sf, data());
    expect(r.values.get("2015-07-01")).toBeCloseTo(10 * sf.rpp.housing[0], 8);
    expect(r.values.get("2026-06-01")).toBeCloseTo(10 * sf.rpp.housing[RPP_YEARS.length - 1], 8);
    expect(r.info.note).toContain("Estimate");
  });

  it("leaves national items alone and says why", () => {
    const r = localSeries("netflix", sf, data());
    expect(r.info.kind).toBe("national");
    expect(r.values.get("2020-01-01")).toBe(10);
    expect(methodFor("sp500").kind).toBe("national");
    expect(methodFor("something-new").kind).toBe("national");
  });

  it("sums the local parts for the grocery bag and a month of living", () => {
    const region = new Map([["0300", flat(1)]]);
    const area = new Map(["eggs", "milk", "ground-beef", "chicken", "bread", "bananas", "gasoline", "electricity"].map((s) => [s, region]));
    const d = data({ area });
    d.national.set("grocery-bag", flat(15.6));
    d.national.set("household-basket", flat(2000));
    const bag = localSeries("grocery-bag", ms, d);
    expect(bag.values.get("2020-01-01")).toBe(6);
    expect(bag.info.estimate).toBe(false);
    const month = localSeries("household-basket", ms, d);
    const rent = (1000 * rppFor(ms, "housing", "2020-01-01")) / 100;
    expect(month.values.get("2020-01-01")).toBeCloseTo(rent + 4 * 6 + 50 + 899 + 10, 2);
    expect(month.info.estimate).toBe(true); // rent is a BEA estimate
    expect(neededSlugs(["household-basket"])).toEqual(expect.arrayContaining(["rent", "grocery-bag", "eggs", "netflix"]));
  });
});

describe("covers", () => {
  it("needs the same start and 90% of the months", () => {
    const nat = flat(1);
    expect(covers(flat(1), nat)).toBe(true);
    expect(covers(new Map(ALL.filter((_, i) => i % 2 === 0).map((m) => [m, 1])), nat)).toBe(false); // every other month
    expect(covers(new Map(ALL.filter((_, i) => i !== 40).map((m) => [m, 1])), nat)).toBe(true); // one gap
    expect(covers(undefined, nat)).toBe(false);
  });
});

describe("summarize / localizeItems", () => {
  it("computes latest, first and same-month changes like the SQL", () => {
    const values = new Map(ALL.map((m, i) => [m, 100 + i]));
    const btc = new Map(ALL.map((m, i) => [m, 1000 * (i + 1)]));
    const s = summarize(values, btc)!;
    expect(s.month).toBe("2026-06-01");
    expect(s.firstMonth).toBe("2015-07-01");
    expect(s.usd).toBe(231);
    expect(s.change1yUsd).toBeCloseTo(231 / 219 - 1, 10);
    expect(s.change10yUsd).toBeCloseTo(231 / 111 - 1, 10);
    expect(s.changeStartSats).toBeCloseTo((231 / 132_000) / (100 / 1000) - 1, 10);
    expect(summarize(new Map(), btc)).toBeNull();
  });

  it("measures first values and 'since' changes from the chosen month (recompute)", () => {
    const values = new Map(ALL.map((m, i) => [m, 100 + i]));
    const btc = new Map(ALL.map((m, i) => [m, 1000 * (i + 1)]));
    const s = summarize(values, btc, "2020-03-01")!;
    const i = ALL.indexOf("2020-03-01"); // 56
    expect(s.firstMonth).toBe("2020-03-01");
    expect(s.firstUsd).toBe(100 + i);
    expect(s.firstSats).toBeCloseTo(((100 + i) / (1000 * (i + 1))) * 1e8, 6);
    expect(s.changeStartUsd).toBeCloseTo(231 / (100 + i) - 1, 10);
    // the latest month and the 1/5/10-year comparisons don't depend on the start
    expect(s.month).toBe("2026-06-01");
    expect(s.change10yUsd).toBeCloseTo(231 / 111 - 1, 10);
    // a series that starts later uses its own first month, not invented data
    const late = new Map(ALL.slice(100).map((m) => [m, 5]));
    expect(summarize(late, btc, "2020-03-01")!.firstMonth).toBe(ALL[100]);
    // a series that ended before the chosen month has nothing to compare
    expect(summarize(new Map(ALL.slice(0, 10).map((m) => [m, 5])), btc, "2020-03-01")).toBeNull();
  });

  it("keeps the U.S. figures next to the local ones", () => {
    const item = { slug: "rent", sats: 2000, usd: 1000, month: "2026-06-01", changeStartSats: -0.5, changeStartUsd: 0.1 } as GoodsLatest;
    const [out] = localizeItems([item], sf, data());
    expect(out.national).toMatchObject({ usd: 1000, sats: 2000 });
    expect(out.usd).toBeCloseTo(10 * sf.rpp.housing[RPP_YEARS.length - 1], 6);
    expect(out.local?.kind).toBe("rpp");
    expect(localizeItems([item], null, data())[0]).toBe(item);
    const points = localHistory("rent", sf, data(), "1y");
    expect(points).toHaveLength(13);
    expect(points[0].sats).toBeCloseTo((points[0].usd / 50_000) * 1e8, 6);
  });

  it("builds BLS area series ids", () => {
    expect(areaSeriesId("APU000074714", "S49B")).toBe("APUS49B74714");
  });
});
