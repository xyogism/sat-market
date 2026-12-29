/**
 * U.S. federal income tax parameters for the Bitcoin Standard calculator's
 * capital gains tax (tax.ts), tax years 2015-2026.
 *
 * For each year and filing status:
 *   ordinary   the ordinary income brackets as [taxable income over, rate]
 *              (short-term gains are taxed like this, on top of other income)
 *   ltcg       long-term capital gains: taxable income over which the 15%
 *              rate starts, and over which the 20% rate starts (0% below)
 *
 * Amounts are TAXABLE income (after deductions), in USD.
 * 2015-2017: before the Tax Cuts and Jobs Act, the 0% / 15% / 20% capital
 * gains rates were tied to the 15% and 39.6% ordinary brackets, so the
 * thresholds are those bracket starts.
 *
 * Years after the newest table reuse it (indexed by the inflation % chosen
 * in the calculator, see bracketsFor in tax.ts); years before 2015 reuse 2015.
 *
 * Sources (IRS Revenue Procedures with the yearly inflation adjustments,
 * cross-checked against the Tax Foundation's yearly tables):
 */
export const TAX_DATA_SOURCES: Record<number, string[]> = {
  2015: ["https://www.irs.gov/pub/irs-drop/rp-14-61.pdf", "https://taxfoundation.org/data/all/federal/2015-tax-brackets/"],
  2016: ["https://www.irs.gov/pub/irs-drop/rp-15-53.pdf", "https://taxfoundation.org/data/all/federal/2016-tax-brackets/"],
  2017: ["https://www.irs.gov/pub/irs-drop/rp-16-55.pdf", "https://taxfoundation.org/data/all/federal/2017-tax-brackets/"],
  2018: ["https://www.irs.gov/pub/irs-drop/rp-18-18.pdf", "https://taxfoundation.org/data/all/federal/2018-tax-brackets/"],
  2019: ["https://www.irs.gov/pub/irs-drop/rp-18-57.pdf", "https://taxfoundation.org/data/all/federal/2019-tax-brackets/"],
  2020: ["https://www.irs.gov/pub/irs-drop/rp-19-44.pdf", "https://taxfoundation.org/data/all/federal/2020-tax-brackets/"],
  2021: ["https://www.irs.gov/pub/irs-drop/rp-20-45.pdf", "https://taxfoundation.org/data/all/federal/2021-tax-brackets/"],
  2022: ["https://www.irs.gov/pub/irs-drop/rp-21-45.pdf", "https://taxfoundation.org/data/all/federal/2022-tax-brackets/"],
  2023: ["https://www.irs.gov/pub/irs-drop/rp-22-38.pdf", "https://taxfoundation.org/data/all/federal/2023-tax-brackets/"],
  2024: ["https://www.irs.gov/pub/irs-drop/rp-23-34.pdf", "https://taxfoundation.org/data/all/federal/2024-tax-brackets/"],
  2025: ["https://www.irs.gov/pub/irs-drop/rp-24-40.pdf", "https://taxfoundation.org/data/all/federal/2025-tax-brackets/"],
  2026: ["https://www.irs.gov/pub/irs-drop/rp-25-32.pdf", "https://taxfoundation.org/data/all/federal/2026-tax-brackets/"],
};

/** Net Investment Income Tax (3.8%): thresholds are set by law and NOT indexed for inflation. */
export const NIIT_RATE = 0.038;
export const NIIT_SOURCE = "https://www.irs.gov/individuals/net-investment-income-tax";

export type FilingStatus = "single" | "mfj" | "hoh";

export const NIIT_THRESHOLD: Record<FilingStatus, number> = { single: 200_000, mfj: 250_000, hoh: 200_000 };

/** Net capital losses can offset up to this much ordinary income a year; the rest carries forward. */
export const CAPITAL_LOSS_LIMIT = 3_000;

export interface YearBrackets {
  /** [taxable income over, marginal rate], ascending, first is [0, ...]. */
  ordinary: [number, number][];
  /** [15% starts over, 20% starts over]. */
  ltcg: [number, number];
}

const PRE_TCJA = [0.1, 0.15, 0.25, 0.28, 0.33, 0.35, 0.396];
const TCJA = [0.1, 0.12, 0.22, 0.24, 0.32, 0.35, 0.37];

/** Bracket starts (7 numbers) + LTCG thresholds, per status. */
type Raw = Record<FilingStatus, [starts: number[], ltcg: [number, number]]>;

const RAW: Record<number, Raw> = {
  2015: {
    single: [[0, 9_225, 37_450, 90_750, 189_300, 411_500, 413_200], [37_450, 413_200]],
    mfj: [[0, 18_450, 74_900, 151_200, 230_450, 411_500, 464_850], [74_900, 464_850]],
    hoh: [[0, 13_150, 50_200, 129_600, 209_850, 411_500, 439_000], [50_200, 439_000]],
  },
  2016: {
    single: [[0, 9_275, 37_650, 91_150, 190_150, 413_350, 415_050], [37_650, 415_050]],
    mfj: [[0, 18_550, 75_300, 151_900, 231_450, 413_350, 466_950], [75_300, 466_950]],
    hoh: [[0, 13_250, 50_400, 130_150, 210_800, 413_350, 441_000], [50_400, 441_000]],
  },
  2017: {
    single: [[0, 9_325, 37_950, 91_900, 191_650, 416_700, 418_400], [37_950, 418_400]],
    mfj: [[0, 18_650, 75_900, 153_100, 233_350, 416_700, 470_700], [75_900, 470_700]],
    hoh: [[0, 13_350, 50_800, 131_200, 212_500, 416_700, 444_550], [50_800, 444_550]],
  },
  2018: {
    single: [[0, 9_525, 38_700, 82_500, 157_500, 200_000, 500_000], [38_600, 425_800]],
    mfj: [[0, 19_050, 77_400, 165_000, 315_000, 400_000, 600_000], [77_200, 479_000]],
    hoh: [[0, 13_600, 51_800, 82_500, 157_500, 200_000, 500_000], [51_700, 452_400]],
  },
  2019: {
    single: [[0, 9_700, 39_475, 84_200, 160_725, 204_100, 510_300], [39_375, 434_550]],
    mfj: [[0, 19_400, 78_950, 168_400, 321_450, 408_200, 612_350], [78_750, 488_850]],
    hoh: [[0, 13_850, 52_850, 84_200, 160_700, 204_100, 510_300], [52_750, 461_700]],
  },
  2020: {
    single: [[0, 9_875, 40_125, 85_525, 163_300, 207_350, 518_400], [40_000, 441_450]],
    mfj: [[0, 19_750, 80_250, 171_050, 326_600, 414_700, 622_050], [80_000, 496_600]],
    hoh: [[0, 14_100, 53_700, 85_500, 163_300, 207_350, 518_400], [53_600, 469_050]],
  },
  2021: {
    single: [[0, 9_950, 40_525, 86_375, 164_925, 209_425, 523_600], [40_400, 445_850]],
    mfj: [[0, 19_900, 81_050, 172_750, 329_850, 418_850, 628_300], [80_800, 501_600]],
    hoh: [[0, 14_200, 54_200, 86_350, 164_900, 209_400, 523_600], [54_100, 473_750]],
  },
  2022: {
    single: [[0, 10_275, 41_775, 89_075, 170_050, 215_950, 539_900], [41_675, 459_750]],
    mfj: [[0, 20_550, 83_550, 178_150, 340_100, 431_900, 647_850], [83_350, 517_200]],
    hoh: [[0, 14_650, 55_900, 89_050, 170_050, 215_950, 539_900], [55_800, 488_500]],
  },
  2023: {
    single: [[0, 11_000, 44_725, 95_375, 182_100, 231_250, 578_125], [44_625, 492_300]],
    mfj: [[0, 22_000, 89_450, 190_750, 364_200, 462_500, 693_750], [89_250, 553_850]],
    hoh: [[0, 15_700, 59_850, 95_350, 182_100, 231_250, 578_100], [59_750, 523_050]],
  },
  2024: {
    single: [[0, 11_600, 47_150, 100_525, 191_950, 243_725, 609_350], [47_025, 518_900]],
    mfj: [[0, 23_200, 94_300, 201_050, 383_900, 487_450, 731_200], [94_050, 583_750]],
    hoh: [[0, 16_550, 63_100, 100_500, 191_950, 243_700, 609_350], [63_000, 551_350]],
  },
  2025: {
    single: [[0, 11_925, 48_475, 103_350, 197_300, 250_525, 626_350], [48_350, 533_400]],
    mfj: [[0, 23_850, 96_950, 206_700, 394_600, 501_050, 751_600], [96_700, 600_050]],
    hoh: [[0, 17_000, 64_850, 103_350, 197_300, 250_500, 626_350], [64_750, 566_700]],
  },
  2026: {
    single: [[0, 12_400, 50_400, 105_700, 201_775, 256_225, 640_600], [49_450, 545_500]],
    mfj: [[0, 24_800, 100_800, 211_400, 403_550, 512_450, 768_700], [98_900, 613_700]],
    hoh: [[0, 17_700, 67_450, 105_700, 201_775, 256_200, 640_600], [66_200, 579_600]],
  },
};

export const FIRST_TAX_YEAR = 2015;
export const LATEST_TAX_YEAR = 2026;

/** The published table for `year` (no indexing). Throws for years without one. */
export function publishedBrackets(year: number, status: FilingStatus): YearBrackets {
  const raw = RAW[year]?.[status];
  if (!raw) throw new RangeError(`No tax table for ${year}`);
  const rates = year < 2018 ? PRE_TCJA : TCJA;
  return { ordinary: raw[0].map((from, i) => [from, rates[i]]), ltcg: raw[1] };
}
