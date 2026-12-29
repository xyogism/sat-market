import { describe, expect, it } from "vitest";
import { AREA_ITEMS, areaSeries, areaSeriesId, ITEMS } from "./items";

describe("regional series", () => {
  it("swaps the area code into the national series id", () => {
    expect(areaSeriesId("APU0000708111", "0100")).toBe("APU0100708111");
    expect(areaSeriesId("APU000074714", "S49B")).toBe("APUS49B74714");
  });

  it("asks for every regional item in the 4 regions, gasoline and electricity in the metros too", () => {
    const all = areaSeries();
    expect(all.length).toBe(7 * 4 + 2 * (4 + 21));
    expect(all).toContainEqual(["eggs", "0300", "APU0300708111"]);
    expect(all).toContainEqual(["gasoline", "S49B", "APUS49B74714"]);
    expect(all.some(([slug, area]) => slug === "eggs" && area.startsWith("S"))).toBe(false);
    expect(new Set(all.map(([, , id]) => id)).size).toBe(all.length);
  });

  it("only lists BLS average-price items", () => {
    for (const slug of Object.keys(AREA_ITEMS)) {
      const it = ITEMS.find((i) => i.slug === slug);
      expect(it?.provider).toBe("bls");
      expect(it?.seriesId).toMatch(/^APU0000/);
    }
  });
});
