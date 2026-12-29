import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { INCOME_SERIES } from "./data/income";
import { INCOME_REFRESH_DAYS, incomeFetchDue, incomeYearsToFetch } from "./income";
import { annualValues, blsLimits } from "./sources/bls";

const DAY = 86_400_000;

describe("income series list", () => {
  it("has 52 CE series (4 items x 13 groups) and 6 CPS series, all unique and well formed", () => {
    expect(INCOME_SERIES).toHaveLength(58);
    expect(new Set(INCOME_SERIES).size).toBe(58);
    for (const id of INCOME_SERIES) expect(id).toMatch(/^(CXU(INCAFTTX|INCBEFTX|TOTALEXP|INSPENSN)LB(0101|010[2-6]|120[2-8])M|LEU025\d{7})$/);
  });

  it("matches the web's snapshot (same ids), when the web folder is next to this one", () => {
    const file = resolve(import.meta.dirname, "../../web/src/lib/standard/income/snapshot.ts");
    if (!existsSync(file)) return; // e.g. inside the worker's Docker image
    const ids = [...readFileSync(file, "utf8").matchAll(/^ {2}((?:CXU|LEU)\w+): \[/gm)].map((m) => m[1]);
    expect([...ids].sort()).toEqual([...INCOME_SERIES].sort());
  });
});

describe("annualValues", () => {
  it("keeps A01 (CE), M13 and Q05 (CPS annual averages); skips months, quarters and '-'", () => {
    const data = [
      { year: "2024", period: "A01", value: "78535" },
      { year: "2025", period: "Q05", value: "1204" },
      { year: "2025", period: "Q04", value: "1214" },
      { year: "2023", period: "M13", value: "300.1" },
      { year: "2023", period: "M01", value: "299" },
      { year: "2022", period: "A01", value: "-" },
    ];
    expect(annualValues(data)).toEqual([
      { year: 2023, value: 300.1 },
      { year: 2024, value: 78535 },
      { year: 2025, value: 1204 },
    ]);
  });

  it("knows the API's limits", () => {
    expect(blsLimits(false)).toEqual({ series: 25, years: 10 });
    expect(blsLimits(true)).toEqual({ series: 50, years: 20 });
  });
});

describe("income schedule", () => {
  const now = Date.UTC(2026, 9, 8);
  it("fetches when never fetched, then not again for 30 days", () => {
    expect(incomeFetchDue(now, null, null)).toBe(true);
    expect(incomeFetchDue(now, now - 5 * DAY, now - 5 * DAY)).toBe(false);
    expect(incomeFetchDue(now, now - (INCOME_REFRESH_DAYS + 1) * DAY, now - (INCOME_REFRESH_DAYS + 1) * DAY)).toBe(true);
  });

  it("waits a day after a failed attempt (so failures can't eat the daily API quota)", () => {
    expect(incomeFetchDue(now, null, now - 3_600_000)).toBe(false);
    expect(incomeFetchDue(now, null, now - 25 * 3_600_000)).toBe(true);
    expect(incomeFetchDue(now, now - 40 * DAY, now - 3_600_000)).toBe(false);
  });

  it("fills everything from 2015 the first time, then only the last 3 years", () => {
    expect(incomeYearsToFetch(2026, 0)).toEqual([2015, 2026]);
    expect(incomeYearsToFetch(2026, 600)).toEqual([2024, 2026]);
  });
});
