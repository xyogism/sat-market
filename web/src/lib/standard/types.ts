/**
 * Types shared by the Bitcoin Standard calculator (engine, schedule, UI).
 *
 * The big idea: the engine doesn't know anything about "salaries" or "pay
 * frequency". It just replays a list of dated cash-flow events (money in,
 * money out) against BTC's daily closes. Today those events come from a
 * synthetic schedule (see schedule.ts) or from someone's real bank
 * transactions, without touching
 * the engine.
 */
import type { Day } from "./days";
import type { TaxSettings, YearTax } from "./tax";

export type { Day } from "./days";

/** BTC daily close as a compact pair: [day (days since 1970-01-01 UTC), close in USD]. */
export type DailyClose = [day: Day, closeUsd: number];

export type PayFrequency = "biweekly" | "monthly" | "quarterly";

/** How many paychecks a year each frequency means (yearly income is split evenly). */
export const PERIODS_PER_YEAR: Record<PayFrequency, number> = { biweekly: 26, monthly: 12, quarterly: 4 };

/** One dated movement of dollars: a paycheck landing, or a bill being paid. */
export interface CashFlowEvent {
  day: Day;
  kind: "income" | "expense";
  /** Always positive; `kind` says which direction the money moves. */
  usd: number;
  /**
   * The ledger account on the other side of the cash (lib/ledger/), e.g.
   * "expense:living" or "liability:debt:car" (a loan payment). Optional: the
   * engine ignores it except to copy it into the log; absent = the default
   * income / living-expenses account.
   */
  account?: string;
}

/** The holdings a DayPlanner sees: the end of the previous day, at today's price. */
export interface PlannerState {
  day: Day;
  btcUsd: number;
  /** Bitcoin Standard buffer cash (negative = unpaid bills). */
  cashUsd: number;
  btc: number;
  /** The dollars baseline's cash. */
  dollarsCashUsd: number;
  /** Day after the last real price. */
  projected: boolean;
}

/** What a planner does on a day: extra cash flows, and/or assets taken (e.g. by a bankruptcy trustee). */
export interface PlannerActions {
  events?: CashFlowEvent[];
  /**
   * Assets surrendered without a sale by you (no capital gain or loss for you):
   * buffer cash first, then BTC (lot method order), worth up to `standardUsd`
   * at the day's close; the dollars baseline gives up `dollarsUsd` of cash.
   */
  surrender?: { standardUsd: number; dollarsUsd: number; account: string };
}

/**
 * A hook for cash flows that depend on the simulation itself (debt payments
 * that stop when a loan is repaid, "pay off when BTC is up 50%", a trustee
 * taking non-exempt BTC). Stateful: make a new one for every simulate() call.
 */
export interface DayPlanner {
  /** Called once per simulated day, before that day's events. */
  beforeDay(state: PlannerState): PlannerActions | null;
}

/** One movement of the Bitcoin Standard wallet, for the ledger (lib/ledger/). Only kept with `keepLog`. */
export type LogEntry =
  /** Money in (income, a refund): `account` is the credit side. */
  | { day: Day; t: "in"; usd: number; account: string }
  /** Money out (a bill, a loan payment): `account` is the debit side. Paid from cash, after any sales logged before it. */
  | { day: Day; t: "out"; usd: number; account: string }
  | { day: Day; t: "buy"; usd: number; btc: number }
  | { day: Day; t: "sell"; btc: number; proceedsUsd: number; costUsd: number }
  /** Capital gains tax paid (negative = a saving received). */
  | { day: Day; t: "tax"; usd: number }
  /** Assets given up without a sale: cash and BTC (at its cost basis; marketUsd = its value that day). */
  | { day: Day; t: "surrender"; cashUsd: number; btc: number; costUsd: number; marketUsd: number; account: string };

/** Everything the engine needs besides the price history and the events. */
export interface SimulationInputs {
  /** The switch date: first simulated day. */
  startDay: Day;
  /** Last simulated day (normally the newest BTC close we have). */
  endDay: Day;
  /** Income and expenses. Events outside [startDay, endDay] are ignored. */
  events: CashFlowEvent[];
  /**
   * Cash on hand at the switch. On a Bitcoin Standard, everything above
   * `cashBufferUsd` is converted to BTC at the switch date's close; the
   * dollars baseline keeps all of it as cash.
   */
  startCashUsd: number;
  /**
   * Dollars kept as cash at the switch (capped at startCashUsd) and spent
   * before any BTC is sold. One-time: income never tops it back up.
   * 0 = everything is converted.
   */
  cashBufferUsd: number;
  /** BTC already held at the switch (held in BOTH scenarios). */
  startBtc: number;
  /** Tax cost basis of `startBtc`, in USD per BTC. */
  startBtcCostPerBtc: number;
  /**
   * Last day of REAL prices. Days after it are a projection (made-up prices
   * and events): marked `projected`, with their own year rows and summary.
   * Default: endDay (no projection).
   */
  historicalEndDay?: Day;
  /** Capital gains tax on BTC sales. null / omitted = no tax. */
  tax?: TaxSettings | null;
  /**
   * false: don't keep the daily series (the result's `series` is empty). Summaries,
   * year rows and sales are the same. For the sensitivity analysis, which runs
   * hundreds of simulations and only reads their summaries. Default true.
   */
  keepSeries?: boolean;
  /** Cash flows that depend on the simulation (debts). A fresh planner per call. */
  planner?: DayPlanner | null;
  /** true: record every wallet movement in `log` (for the ledger). Default false. */
  keepLog?: boolean;
}

/** A capital gains tax bill not paid yet. */
export interface OwedTax {
  /** The tax year. */
  year: number;
  /** Negative = a saving (loss offset against other income), received on the due day. */
  usd: number;
  /** April 15 of the next year. */
  dueDay: Day;
  /** true: the year isn't over yet, so this is the tax on its gains so far. */
  accrued: boolean;
}

/**
 * A tax lot: some BTC bought on one day for a known number of dollars.
 * When BTC is sold, lots are consumed (fully or partly) in the order chosen
 * by a LotSelector (see lots.ts), and the gain is proceeds minus cost.
 */
export interface Lot {
  acquiredDay: Day;
  btc: number;
  /** Total USD paid for the BTC still in this lot. */
  costUsd: number;
}

/** One (part of a) lot sold to pay an expense. */
export interface Sale {
  day: Day;
  acquiredDay: Day;
  btc: number;
  proceedsUsd: number;
  costUsd: number;
  /** Short term: held <= 365 days. Long term: held > 365 days. */
  term: "short" | "long";
}

/** Holdings of one scenario at the end of a day. */
export interface Holdings {
  /** Negative means debt: expenses that neither cash nor BTC could cover. */
  cashUsd: number;
  btc: number;
  /** cash + btc * that day's close */
  netWorthUsd: number;
}

/** One point of the daily series: both scenarios at that day's close. */
export interface SeriesPoint {
  day: Day;
  btcUsd: number;
  /** Income converted to BTC (the Bitcoin Standard). */
  standard: Holdings;
  /** Same income and expenses, kept in dollars. */
  dollars: Holdings;
  /** Capital gains tax owed but not paid yet (last year's bill before April 15 + this year's so far). */
  taxOwedUsd: number;
  /** standard.netWorthUsd - taxOwedUsd */
  standardAfterTaxUsd: number;
  /** After the last real price: projected. */
  projected: boolean;
}

/** One row of the year-by-year table (values at the last simulated day of the year). */
export interface YearRow {
  year: number;
  /** A year is split in two rows at the last real price: up to today, and the projected rest. */
  startDay: Day;
  endDay: Day;
  projected: boolean;
  standard: Holdings;
  dollars: Holdings;
  incomeUsd: number;
  expensesUsd: number;
  /** Includes the switch-date conversion in the switch year. */
  btcBought: number;
  btcSold: number;
  realizedShortUsd: number;
  realizedLongUsd: number;
  paychecks: number;
  /** Capital gains tax paid in this row (on April 15, for the previous year). Negative = a saving received. */
  taxesPaidUsd: number;
  /** BTC sold to pay those taxes (also in btcSold). */
  btcSoldForTaxes: number;
  /** Tax on this calendar year's gains as of the row's end (paid next April 15). */
  taxOwedUsd: number;
  /** Bitcoin Standard net worth minus all unpaid tax at the row's end. */
  afterTaxNetWorthUsd: number;
}

export interface Summary {
  endDay: Day;
  /** BTC close on endDay. */
  btcUsd: number;
  standard: Holdings;
  dollars: Holdings;
  /** standard - dollars net worth. */
  differenceUsd: number;
  /** difference / dollars net worth; null when the dollars net worth is <= 0 (a % would be meaningless). */
  differencePct: number | null;
  totalIncomeUsd: number;
  totalExpensesUsd: number;
  paychecks: number;
  /** BTC bought (gross): the switch-date conversion plus every paycheck. */
  btcBought: number;
  /** Starting cash converted to BTC on the switch date (USD), i.e. above the buffer. */
  convertedAtSwitchUsd: number;
  /** BTC bought with that conversion (also counted in btcBought). */
  convertedAtSwitchBtc: number;
  /** Cash kept at the switch: min(startCashUsd, cashBufferUsd). */
  startBufferUsd: number;
  /** BTC sold to pay expenses. */
  btcSold: number;
  /** Net change in BTC held since the switch (bought - sold). */
  btcStacked: number;
  realizedShortUsd: number;
  realizedLongUsd: number;
  /** Market value of the BTC still held minus its remaining cost basis. */
  unrealizedGainUsd: number;
  /** Remaining cost basis of the BTC still held. */
  costBasisUsd: number;
  /** First day an expense needed BTC to be sold (the cash buffer was used up, or empty). null = never. */
  cashRanOutDay: Day | null;
  /** First day BTC ran out too and the Bitcoin Standard went into debt. null = never. */
  btcRanOutDay: Day | null;
  /** First day the dollars scenario went into debt. null = never. */
  dollarsDebtDay: Day | null;
  /** Capital gains tax paid so far (net of savings from losses). */
  taxesPaidUsd: number;
  /** BTC sold to pay taxes (included in btcSold). */
  btcSoldForTaxes: number;
  /** Unpaid tax: sum of `owed`. */
  taxOwedUsd: number;
  /** The unpaid bills: last year's (until April 15) and this year's so far. */
  owed: OwedTax[];
  /** standard.netWorthUsd - taxOwedUsd */
  afterTaxNetWorthUsd: number;
  /** After-tax Bitcoin Standard minus dollars (which pays no capital gains tax). */
  afterTaxDifferenceUsd: number;
  afterTaxDifferencePct: number | null;
  /** This summary is at the end of a projection. */
  projected: boolean;
}

export interface SimulationResult {
  /** At the last REAL price (today). */
  summary: Summary;
  /** At the end of the projection; null without one. */
  projection: Summary | null;
  /** The lot selection method used, e.g. "FIFO". */
  lotMethod: string;
  /** Each finished tax year's bill (empty without taxes). */
  taxYears: YearTax[];
  /** One point per day from startDay to endDay (projection included). */
  series: SeriesPoint[];
  years: YearRow[];
  /** Every lot sale, oldest first (handy for tax reports and tests). */
  sales: Sale[];
  /** Lots still held at the end. */
  openLots: Lot[];
  /** Every wallet movement (only with `keepLog`; empty otherwise). */
  log: LogEntry[];
}
