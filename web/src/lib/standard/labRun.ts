/**
 * One recalculation of the calculator + projection lab: the current setup
 * (a full ModelRun for the results page) plus the saved scenarios being
 * compared (only what the comparison chart and table need). Pure: runs in
 * the web worker (lab.worker.ts), or on the main thread where workers
 * aren't available.
 */
import { type CalculatorInputs, runEstimateModel } from "./calculator";
import { ymd } from "./days";
import type { ModelRun, ModelSettings } from "./model";
import type { PriceLookup } from "./prices";
import type { SimulationResult } from "./types";

/** What a run is built from: the numbers typed into the estimates form (kept in the browser). */
export type JobSource = { kind: "estimates"; inputs: CalculatorInputs };

export interface LabJob {
  source: JobSource;
  /** The setup on screen. */
  current: ModelSettings;
  /**
   * Saved scenarios to compare: their assumptions (and cash buffer) on the same personal inputs,
   * or (estimates mode, scenarios with an income preset / saving rate) on `inputs`.
   */
  compare: { id: string; settings: ModelSettings; cashBufferUsd: number; inputs?: CalculatorInputs }[];
}

/** A compared scenario, reduced to what the chart and table show. */
export interface ComparedRun {
  id: string;
  /** After-tax net worth (before-tax without taxes) at the end of the run. */
  endNetWorthUsd: number;
  /** Tax paid + still owed at the end. */
  totalTaxesUsd: number;
  btcAtEnd: number;
  /** Calendar year BTC ran out (the Bitcoin Standard went into debt), or null. */
  btcRanOutYear: number | null;
  /** "FIFO" / "HIFO" / "LIFO" (the winner, with Best). */
  method: string;
  /** Net worth (after tax when taxed) per sampled day: [day, usd, btcUsd]. */
  series: [day: number, usd: number, btcUsd: number][];
}

export interface LabResult {
  run: ModelRun | null;
  currentRow: ComparedRun | null;
  compared: ComparedRun[];
}

function runOne(
  source: JobSource,
  settings: ModelSettings,
  prices: PriceLookup,
  cashBufferUsd?: number,
  own?: CalculatorInputs,
): ModelRun | null {
  const base = own ?? source.inputs;
  const inputs = cashBufferUsd === undefined ? base : { ...base, cashBufferUsd };
  return runEstimateModel(inputs, settings, prices);
}

/** Net worth of the Bitcoin Standard at a series point (after tax when taxed). */
const netWorthAt = (p: SimulationResult["series"][number], taxed: boolean) => (taxed ? p.standardAfterTaxUsd : p.standard.netWorthUsd);

/**
 * At most `maxPoints` points of a run's net worth (always including the first and last day).
 */
export function summarize(id: string, run: ModelRun, maxPoints = 600): ComparedRun {
  const r = run.result;
  const end = r.projection ?? r.summary;
  const step = Math.max(1, Math.ceil(r.series.length / maxPoints));
  const series: ComparedRun["series"] = [];
  for (let i = 0; i < r.series.length; i += step) {
    const p = r.series[i];
    series.push([p.day, netWorthAt(p, run.taxed), p.btcUsd]);
  }
  const last = r.series[r.series.length - 1];
  if (last && series[series.length - 1]?.[0] !== last.day) {
    series.push([last.day, netWorthAt(last, run.taxed), last.btcUsd]);
  }
  return {
    id,
    endNetWorthUsd: (run.taxed ? end.afterTaxNetWorthUsd : end.standard.netWorthUsd),
    totalTaxesUsd: end.taxesPaidUsd + end.taxOwedUsd,
    btcAtEnd: end.standard.btc,
    btcRanOutYear: end.btcRanOutDay === null ? null : ymd(end.btcRanOutDay).year,
    method: run.method,
    series,
  };
}

/** Drop the big arrays of FIFO/HIFO runs kept for "Best" (only their summaries are shown). */
function slim(r: SimulationResult): SimulationResult {
  return { ...r, series: [], sales: [], years: [], openLots: [], log: [] };
}

export function computeLabJob(job: LabJob, prices: PriceLookup): LabResult {
  const run = runOne(job.source, job.current, prices);
  const compared: ComparedRun[] = [];
  for (const c of job.compare) {
    const r = runOne(job.source, c.settings, prices, c.cashBufferUsd, c.inputs);
    if (r) compared.push(summarize(c.id, r));
  }
  return {
    run: run && run.compared ? { ...run, compared: { fifo: slim(run.compared.fifo), hifo: slim(run.compared.hifo) } } : run,
    currentRow: run ? summarize("current", run) : null,
    compared,
  };
}
