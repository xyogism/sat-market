/**
 * Capital gains tax (tax.ts), checked by hand against the IRS tables in
 * taxData.ts. Run with:  npm test
 */
import { describe, expect, it } from "vitest";
import { bracketsFor, computeYearTax, DEFAULT_TAX_SETTINGS, longTermTax, netGains, ordinaryTax, type TaxSettings } from "./tax";

const single2024 = bracketsFor(2024, "single", 0);
const settings = (over: Partial<TaxSettings> = {}): TaxSettings => ({ ...DEFAULT_TAX_SETTINGS, niit: false, ...over });
const tax = (year: number, shortUsd: number, longUsd: number, over: Partial<TaxSettings> = {}) =>
  computeYearTax(year, { shortUsd, longUsd }, { shortUsd: 0, longUsd: 0 }, settings(over));

describe("federal brackets", () => {
  it("ordinary tax on $60,000 (single, 2024): 10% + 12% + 22% slices", () => {
    // 11,600 * 10% + (47,150 - 11,600) * 12% + (60,000 - 47,150) * 22% = 1,160 + 4,266 + 2,827
    expect(ordinaryTax(60_000, single2024)).toBeCloseTo(8_253, 6);
  });

  it("long-term gains stack on top of ordinary income: 0% up to the threshold, then 15%", () => {
    // 2024 single: 15% starts over $47,025. On $40,000 of income, $7,025 is at 0% and $2,975 at 15%.
    expect(longTermTax(10_000, 40_000, single2024)).toBeCloseTo(446.25, 6);
    expect(longTermTax(10_000, 60_000, single2024)).toBeCloseTo(1_500, 6);
    // 20% over $518,900: $10,000 on $515,000 = 3,900 at 15% + 6,100 at 20%
    expect(longTermTax(10_000, 515_000, single2024)).toBeCloseTo(585 + 1_220, 6);
  });

  it("short-term gains are taxed at the marginal ordinary rate", () => {
    expect(tax(2024, 10_000, 0).taxUsd).toBeCloseTo(2_200, 6); // 60k -> 70k, all in the 22% bracket
    // Married filing jointly 2026 on $100,000: $800 at 12% (to $100,800), $19,200 at 22%
    expect(tax(2026, 20_000, 0, { filingStatus: "mfj", otherIncomeUsd: 100_000 }).taxUsd).toBeCloseTo(96 + 4_224, 6);
  });

  it("uses the pre-2018 tables (39.6% era): 2015 long-term 0% up to the top of the 15% bracket", () => {
    // 2015 single: 0% up to $37,450. $30,000 + $10,000: 7,450 at 0%, 2,550 at 15%
    expect(tax(2015, 0, 10_000, { otherIncomeUsd: 30_000 }).taxUsd).toBeCloseTo(382.5, 6);
    expect(bracketsFor(2016, "hoh", 0).ordinary[6]).toEqual([441_000, 0.396]);
  });

  it("indexes the newest table for later years (or holds it flat)", () => {
    const later = bracketsFor(2028, "single", 0.03);
    expect(later.tableYear).toBe(2026);
    expect(later.ordinary[1][0]).toBeCloseTo(12_400 * 1.03 ** 2, 6);
    expect(later.ltcg[0]).toBeCloseTo(49_450 * 1.03 ** 2, 6);
    expect(bracketsFor(2030, "single", 0).ltcg).toEqual([49_450, 545_500]);
  });

  it("adds NIIT on gains above the threshold, and a flat state rate", () => {
    // Single 2024, $190,000 + $50,000 long term: LT all at 15% = 7,500; MAGI 240k is 40k over 200k -> 3.8% * 40k
    const t = tax(2024, 0, 50_000, { otherIncomeUsd: 190_000, niit: true, stateRate: 0.05 });
    expect(t.federalUsd).toBeCloseTo(7_500, 6);
    expect(t.niitUsd).toBeCloseTo(1_520, 6);
    expect(t.stateUsd).toBeCloseTo(2_500, 6);
    expect(t.taxUsd).toBeCloseTo(11_520, 6);
  });

  it("flat mode uses your own short / long term rates (no NIIT, no state)", () => {
    const t = tax(2024, 10_000, 10_000, { mode: "flat", flatShortRate: 0.3, flatLongRate: 0.15, niit: true, stateRate: 0.05 });
    expect(t.taxUsd).toBeCloseTo(3_000 + 1_500, 6);
  });
});

describe("netting gains and losses (Schedule D)", () => {
  it("nets short against long term; what's left keeps its character", () => {
    expect(netGains({ shortUsd: 5_000, longUsd: -2_000 }, { shortUsd: 0, longUsd: 0 })).toMatchObject({ netShortUsd: 3_000, netLongUsd: 0 });
    expect(netGains({ shortUsd: -1_000, longUsd: 4_000 }, { shortUsd: 0, longUsd: 0 })).toMatchObject({ netShortUsd: 0, netLongUsd: 3_000 });
  });

  it("a net loss offsets up to $3,000 of other income (a negative tax) and carries the rest forward", () => {
    // +5,000 short, -8,000 long: a 3,000 net long-term loss, all used against other income.
    const t = tax(2024, 5_000, -8_000);
    expect(t.lossOffsetUsd).toBe(3_000);
    expect(t.taxUsd).toBeCloseTo(-660, 6); // 3,000 less income in the 22% bracket
    expect(t.carryOut).toEqual({ shortUsd: 0, longUsd: 0 });

    // -10,000 short: 3,000 used, 7,000 carried forward as short term.
    const y1 = tax(2024, -10_000, 0);
    expect(y1.taxUsd).toBeCloseTo(-660, 6);
    expect(y1.carryOut).toEqual({ shortUsd: 7_000, longUsd: 0 });

    // Next year: +5,000 long term against the 7,000 short-term carryforward -> 2,000 net loss, used up.
    const y2 = computeYearTax(2025, { shortUsd: 0, longUsd: 5_000 }, y1.carryOut, settings());
    expect(y2.netLongUsd).toBe(0);
    expect(y2.lossOffsetUsd).toBe(2_000);
    expect(y2.carryOut).toEqual({ shortUsd: 0, longUsd: 0 });
    expect(y2.taxUsd).toBeCloseTo(-440, 6); // 2025 single: $58,000-$60,000 is in the 22% bracket
  });

  it("uses short-term losses first for the $3,000 and keeps each kind's character", () => {
    const t = tax(2024, -2_000, -5_000);
    expect(t.carryOut).toEqual({ shortUsd: 0, longUsd: 4_000 });
  });
});
