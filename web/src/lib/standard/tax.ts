/**
 * Capital gains tax on the BTC the Bitcoin Standard sells. Pure functions,
 * tested in tax.test.ts.
 *
 * Only BTC sales are taxed: income in the calculator is already take-home
 * (after its own taxes). Per tax year:
 *
 *   1. Net the year's realized gains and losses the way Schedule D does:
 *      short term with short term, long term with long term (each including
 *      losses carried forward with their character), then one against the
 *      other.
 *   2. A net gain is taxed on top of your other taxable income:
 *        short term  at ordinary rates (the extra tax it adds),
 *        long term   at 0% / 15% / 20%, stacked above ordinary income,
 *        NIIT        optional 3.8% on the gain above the NIIT threshold,
 *        state       optional flat % of the net gain.
 *      A net loss offsets up to $3,000 of other income (a NEGATIVE tax: the
 *      saving on your other taxes) and the rest carries forward.
 *   "Flat" mode replaces all of step 2 with your own short / long term rates.
 *
 * Simplifications (documented in the UI notes and README):
 *   - "Other taxable income" is after deductions; no standard deduction,
 *     AMT, phase-outs or credits are modelled. MAGI for NIIT is approximated
 *     as other income + net gains.
 *   - State tax is a flat rate on net gains only (losses don't reduce it,
 *     and there is no state carryforward).
 *   - Years after the newest IRS table reuse it, indexed by `bracketInflation`
 *     per year (0 = held flat). NIIT thresholds are never indexed (by law).
 */
import {
  CAPITAL_LOSS_LIMIT,
  FIRST_TAX_YEAR,
  type FilingStatus,
  LATEST_TAX_YEAR,
  NIIT_RATE,
  NIIT_THRESHOLD,
  publishedBrackets,
  type YearBrackets,
} from "./taxData";

export type { FilingStatus } from "./taxData";

export interface TaxSettings {
  /** "brackets": U.S. federal brackets (+ NIIT, + state). "flat": your own two rates. */
  mode: "brackets" | "flat";
  filingStatus: FilingStatus;
  /** Other taxable income per year (after deductions), USD: the gains stack on top of it. */
  otherIncomeUsd: number;
  /** State tax on net gains, as a fraction (0.05 = 5%). */
  stateRate: number;
  /** Include the 3.8% Net Investment Income Tax. */
  niit: boolean;
  /** Flat mode: rates as fractions. */
  flatShortRate: number;
  flatLongRate: number;
  /** Other income grows by this fraction per year after `baseYear` (the projection's raise %). */
  otherIncomeGrowth: number;
  /** Brackets for years after the newest table grow by this fraction per year (0 = held flat). */
  bracketInflation: number;
  /** The year `otherIncomeUsd` is for; earlier years use it unchanged. */
  baseYear: number;
}

export const DEFAULT_TAX_SETTINGS: TaxSettings = {
  mode: "brackets",
  filingStatus: "single",
  otherIncomeUsd: 60_000,
  stateRate: 0,
  niit: true,
  flatShortRate: 0.3,
  flatLongRate: 0.15,
  otherIncomeGrowth: 0,
  bracketInflation: 0,
  baseYear: LATEST_TAX_YEAR,
};

/** Realized gains (negative = losses) of one kind, in USD. */
export interface GainsByTerm {
  shortUsd: number;
  longUsd: number;
}

export interface YearTax {
  year: number;
  /** Total tax for the year: federal + NIIT + state. Negative = a saving on your other taxes (loss offset). */
  taxUsd: number;
  federalUsd: number;
  niitUsd: number;
  stateUsd: number;
  /** Net taxable gains after netting and carryforwards (0 when there is a net loss). */
  netShortUsd: number;
  netLongUsd: number;
  /** Net loss used against other income this year (<= $3,000). */
  lossOffsetUsd: number;
  /** Losses carried into next year, as positive amounts. */
  carryOut: GainsByTerm;
  /** The table used: the year itself, or the newest one (indexed). */
  tableYear: number;
}

/** The brackets for a year: the published table, or the newest one indexed by `inflation` per year. */
export function bracketsFor(year: number, status: FilingStatus, inflation: number): YearBrackets & { tableYear: number } {
  if (year <= LATEST_TAX_YEAR) {
    const tableYear = Math.max(year, FIRST_TAX_YEAR);
    return { ...publishedBrackets(tableYear, status), tableYear };
  }
  const base = publishedBrackets(LATEST_TAX_YEAR, status);
  const f = (1 + inflation) ** (year - LATEST_TAX_YEAR);
  return {
    ordinary: base.ordinary.map(([from, rate]) => [from * f, rate]),
    ltcg: [base.ltcg[0] * f, base.ltcg[1] * f],
    tableYear: LATEST_TAX_YEAR,
  };
}

/** Federal tax on `taxable` dollars of ordinary income. */
export function ordinaryTax(taxable: number, brackets: YearBrackets): number {
  let tax = 0;
  const b = brackets.ordinary;
  for (let i = 0; i < b.length; i++) {
    const [from, rate] = b[i];
    const to = i + 1 < b.length ? b[i + 1][0] : Infinity;
    if (taxable <= from) break;
    tax += (Math.min(taxable, to) - from) * rate;
  }
  return tax;
}

/** Tax on `gain` dollars of long-term gains stacked on top of `ordinaryIncome` (0% / 15% / 20%). */
export function longTermTax(gain: number, ordinaryIncome: number, brackets: YearBrackets): number {
  const [at15, at20] = brackets.ltcg;
  const lo = Math.max(ordinaryIncome, 0);
  const hi = lo + gain;
  const inBand = (from: number, to: number) => Math.max(0, Math.min(hi, to) - Math.max(lo, from));
  return inBand(at15, at20) * 0.15 + inBand(at20, Infinity) * 0.2;
}

/** Other taxable income in `year` (grows after the base year). */
export function otherIncomeFor(year: number, s: TaxSettings): number {
  return year > s.baseYear ? s.otherIncomeUsd * (1 + s.otherIncomeGrowth) ** (year - s.baseYear) : s.otherIncomeUsd;
}

/**
 * Schedule D netting: each term with its own carryforward, then one against
 * the other. Returns the taxable net gains, or the net loss split by character.
 */
export function netGains(realized: GainsByTerm, carryIn: GainsByTerm) {
  const st = realized.shortUsd - carryIn.shortUsd;
  const lt = realized.longUsd - carryIn.longUsd;
  if (st >= 0 && lt >= 0) return { netShortUsd: st, netLongUsd: lt, lossShortUsd: 0, lossLongUsd: 0 };
  if (st < 0 && lt < 0) return { netShortUsd: 0, netLongUsd: 0, lossShortUsd: -st, lossLongUsd: -lt };
  const net = st + lt;
  if (net >= 0) {
    // The loss in one term is used up against the gain in the other; what's left keeps the gain's character.
    return st >= 0
      ? { netShortUsd: net, netLongUsd: 0, lossShortUsd: 0, lossLongUsd: 0 }
      : { netShortUsd: 0, netLongUsd: net, lossShortUsd: 0, lossLongUsd: 0 };
  }
  // A net loss keeps the character of the term that had the loss.
  return st < 0
    ? { netShortUsd: 0, netLongUsd: 0, lossShortUsd: -net, lossLongUsd: 0 }
    : { netShortUsd: 0, netLongUsd: 0, lossShortUsd: 0, lossLongUsd: -net };
}

/** The capital gains tax for one tax year. */
export function computeYearTax(year: number, realized: GainsByTerm, carryIn: GainsByTerm, s: TaxSettings): YearTax {
  const { netShortUsd, netLongUsd, lossShortUsd, lossLongUsd } = netGains(realized, carryIn);
  const brackets = bracketsFor(year, s.filingStatus, s.bracketInflation);
  const other = Math.max(otherIncomeFor(year, s), 0);

  // A net loss: up to $3,000 offsets other income (short-term losses first), the rest carries forward.
  const totalLoss = lossShortUsd + lossLongUsd;
  const lossOffsetUsd = Math.min(totalLoss, CAPITAL_LOSS_LIMIT);
  const fromShort = Math.min(lossShortUsd, lossOffsetUsd);
  const carryOut = { shortUsd: lossShortUsd - fromShort, longUsd: lossLongUsd - (lossOffsetUsd - fromShort) };

  let federalUsd = 0;
  let niitUsd = 0;
  let stateUsd = 0;
  if (s.mode === "flat") {
    federalUsd = netShortUsd * s.flatShortRate + netLongUsd * s.flatLongRate - lossOffsetUsd * s.flatShortRate;
  } else {
    if (lossOffsetUsd > 0) {
      federalUsd = ordinaryTax(Math.max(other - lossOffsetUsd, 0), brackets) - ordinaryTax(other, brackets);
    } else {
      const ordinary = other + netShortUsd;
      federalUsd = ordinaryTax(ordinary, brackets) - ordinaryTax(other, brackets) + longTermTax(netLongUsd, ordinary, brackets);
    }
    const gains = netShortUsd + netLongUsd;
    if (s.niit && gains > 0) {
      niitUsd = NIIT_RATE * Math.min(gains, Math.max(0, other + gains - NIIT_THRESHOLD[s.filingStatus]));
    }
    stateUsd = gains * s.stateRate;
  }

  return {
    year,
    taxUsd: federalUsd + niitUsd + stateUsd,
    federalUsd,
    niitUsd,
    stateUsd,
    netShortUsd,
    netLongUsd,
    lossOffsetUsd,
    carryOut,
    tableYear: brackets.tableYear,
  };
}
