/**
 * The calculator's full model on top of the engine: capital gains tax, the
 * lot method ("Best" = run FIFO and HIFO, keep the winner) and the forward
 * projection (made-up future prices + future income and expenses).
 *
 * The estimates form (calculator.ts) builds the cash-flow events for it.
 */
import { type Day, ymd } from "./days";
import { simulate } from "./engine";
import { LOT_SELECTORS, type LotMethodName } from "./lots";
import type { PriceLookup } from "./prices";
import {
  buildPricePath,
  type CycleParams,
  DEFAULT_CYCLE,
  type PathSpec,
  projectionEndDay,
  type ScenarioKey,
  type Shock,
  withProjection,
} from "./projection";
import type { Growth } from "./schedule";
import type { TaxSettings } from "./tax";
import type { CashFlowEvent, SimulationResult } from "./types";

export type LotMethod = "best" | LotMethodName;

/** The tax choices people make (the rest of TaxSettings comes from the projection settings). */
export type TaxInputs = Pick<
  TaxSettings,
  "mode" | "filingStatus" | "otherIncomeUsd" | "stateRate" | "niit" | "flatShortRate" | "flatLongRate"
>;

export interface ProjectionSettings {
  /** Years past today; 0 = no projection. */
  years: number;
  scenario: ScenarioKey;
  /** The scenario's yearly BTC growth (trend, for the cycle), as a fraction. */
  cagr: number;
  /** Yearly raise of income (and of other taxable income), as a fraction. */
  raise: number;
  /** Yearly expense inflation, also used to index tax brackets after the newest table, as a fraction. */
  inflation: number;
  /** The 4-year cycle's shape (used by the "cycle" scenario). Default: DEFAULT_CYCLE. */
  cycle?: CycleParams;
  /** A stress test on the price path (projection lab). */
  shock?: Shock | null;
  /** Typed BTC prices at year ends: year -> USD (projection lab). */
  overrides?: Record<number, number>;
  /** Future expenses x this factor from today on (1.5 = "+50%"). Default 1. */
  expenseFactor?: number;
}

export interface ModelSettings {
  lotMethod: LotMethod;
  /** null = no taxes. */
  tax: TaxInputs | null;
  projection: ProjectionSettings;
}

export const DEFAULT_TAX_INPUTS: TaxInputs = {
  mode: "brackets",
  filingStatus: "single",
  otherIncomeUsd: 60_000,
  stateRate: 0,
  niit: true,
  flatShortRate: 0.3,
  flatLongRate: 0.15,
};

export const DEFAULT_MODEL_SETTINGS: ModelSettings = {
  lotMethod: "best",
  tax: DEFAULT_TAX_INPUTS,
  projection: {
    years: 10,
    scenario: "base",
    cagr: 0.25,
    raise: 0.03,
    inflation: 0.03,
    cycle: DEFAULT_CYCLE,
    shock: null,
    overrides: {},
    expenseFactor: 1,
  },
};

/** A person's starting point plus where their cash flows come from. */
export interface ModelScenario {
  startDay: Day;
  startCashUsd: number;
  cashBufferUsd: number;
  startBtc: number;
  /** null = BTC's close on the start day. */
  startBtcCostPerBtc: number | null;
  /** Every income / expense event up to endDay. `growth` is null without a projection. */
  buildEvents(endDay: Day, growth: Growth | null): CashFlowEvent[];
}

export interface ModelRun {
  /** The run shown: the chosen (or winning) lot method. */
  result: SimulationResult;
  method: LotMethodName;
  requested: LotMethod;
  /** Capital gains tax was on. */
  taxed: boolean;
  /** With "Best": both runs, to show what the winner gained. */
  compared: { fifo: SimulationResult; hifo: SimulationResult } | null;
  /** The projection used, with the assumed BTC price on its last day; null without one. */
  projection: (ProjectionSettings & { endDay: Day; endPriceUsd: number }) | null;
}

/** Extra knobs for callers that run many models (the sensitivity analysis). */
/**
 * The settings with the projection turned off (0 years): a run on real
 * prices only, from the switch date to the newest close. The History view
 * uses it, so nothing projected reaches its numbers (not even the Best lot
 * method's choice, which otherwise looks at the projection's end).
 */
export function historyOnly(settings: ModelSettings): ModelSettings {
  return settings.projection.years === 0 ? settings : { ...settings, projection: { ...settings.projection, years: 0 } };
}

export interface RunOptions {
  /** Stop on this day instead of the projection's end (clamped to [start, projection end]). */
  endDay?: Day;
  /** The price lookup for these settings, made once by the caller (see modelPrices). */
  prices?: PriceLookup;
  /** false: no daily series in the results (see SimulationInputs.keepSeries). */
  keepSeries?: boolean;
  /** true: keep the wallet log. */
  keepLog?: boolean;
}

/** Real history, followed by the projection's assumed path when there is one. */
export function modelPrices(history: PriceLookup, p: ProjectionSettings): PriceLookup {
  if (p.years <= 0) return history;
  const today = history.lastDay;
  const endDay = projectionEndDay(today, p.years);
  return withProjection(history, endDay, buildPricePath(pathSpec(p), today, history.closeOn(today), endDay, history));
}

/** What "Best" compares: after-tax net worth at the end of the run (the projection's end, if any). */
export const finalAfterTax = (r: SimulationResult) => (r.projection ?? r.summary).afterTaxNetWorthUsd;

export function runModel(scenario: ModelScenario, settings: ModelSettings, history: PriceLookup, options: RunOptions = {}): ModelRun {
  const today = history.lastDay;
  const baseYear = ymd(today).year;
  const p = settings.projection;
  const projecting = p.years > 0;
  const fullEnd = projecting ? projectionEndDay(today, p.years) : today;
  const endDay = options.endDay === undefined ? fullEnd : Math.min(Math.max(options.endDay, scenario.startDay), fullEnd);
  const prices = options.prices ?? modelPrices(history, p);
  const growth: Growth | null = projecting ? { baseYear, raise: p.raise, inflation: p.inflation } : null;
  const tax: TaxSettings | null = settings.tax
    ? { ...settings.tax, otherIncomeGrowth: projecting ? p.raise : 0, bracketInflation: p.inflation, baseYear }
    : null;

  const events = scaleFutureExpenses(scenario.buildEvents(endDay, growth), today, projecting ? (p.expenseFactor ?? 1) : 1);
  const inputs = {
    startDay: scenario.startDay,
    endDay,
    historicalEndDay: today,
    events,
    startCashUsd: scenario.startCashUsd,
    cashBufferUsd: scenario.cashBufferUsd,
    startBtc: scenario.startBtc,
    startBtcCostPerBtc: scenario.startBtcCostPerBtc ?? history.closeOn(scenario.startDay),
    tax,
    keepSeries: options.keepSeries,
    keepLog: options.keepLog,
  };
  const run = (m: LotMethodName): SimulationResult => simulate(inputs, prices, LOT_SELECTORS[m]);
  const projection = projecting ? { ...p, endDay: fullEnd, endPriceUsd: prices.closeOn(fullEnd) } : null;

  if (settings.lotMethod !== "best") {
    const result = run(settings.lotMethod);
    return { result, method: settings.lotMethod, requested: settings.lotMethod, taxed: !!tax, compared: null, projection };
  }
  const fifo = run("fifo");
  const hifo = run("hifo");
  // HIFO only wins when it's clearly better (by more than rounding): FIFO needs no special records.
  const method: LotMethodName = finalAfterTax(hifo) > finalAfterTax(fifo) + 0.5 ? "hifo" : "fifo";
  return { result: method === "hifo" ? hifo : fifo, method, requested: "best", taxed: !!tax, compared: { fifo, hifo }, projection };
}

/** The price-path part of the projection settings. */
export const pathSpec = (p: ProjectionSettings): PathSpec => ({
  scenario: p.scenario,
  cagr: p.cagr,
  cycle: p.cycle ?? DEFAULT_CYCLE,
  shock: p.shock ?? null,
  overrides: p.overrides ?? {},
});

/** Expenses after `today` times `factor` (the "expenses +50%" stress test). */
export function scaleFutureExpenses(events: CashFlowEvent[], today: Day, factor: number): CashFlowEvent[] {
  if (factor === 1) return events;
  return events.map((e) => (e.kind === "expense" && e.day > today ? { ...e, usd: e.usd * factor } : e));
}
