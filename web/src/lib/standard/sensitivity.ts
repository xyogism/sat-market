/**
 * Sensitivity analysis and goal solver for the Bitcoin Standard calculator
 * (/standard/analysis). Pure functions on top of the same engine and model as
 * the calculator (taxes, lot method, cash buffer, projection and the lab's
 * price path): nothing here simulates anything itself.
 *
 *   heatmap       take-home income x saving rate -> the outcome at a target date
 *   tipping point for one income, the lowest saving rate at which BTC never
 *                 runs out (no debt) through the target date, found by bisection
 *                 between the grid rows where it flips; plus the "knife edge":
 *                 how many dollars one percentage point of saving rate is worth there
 *   goal solver   "₿X / $Y by <date>": the take-home income needed at a saving
 *                 rate (or fixed expenses), or the saving rate needed at an income
 *   entry points  the same questions for other switch dates (peaks and bottoms
 *                 read from the price history)
 *
 * Everything is a task (`runSensTask`) so it can run in a pool of web workers
 * (sens.worker.ts). Tested in sensitivity.test.ts.
 *
 * The outcome is monotonic in income and saving rate for ordinary inputs (more
 * money in, or less out, never leaves you with less BTC), but taxes, lot
 * selection and a negative saving rate (expenses grow with income) can break
 * that, so the searches sample first, bisect inside the first bracket that
 * crosses the goal, and report when the samples weren't monotonic.
 */
import { type CalculatorInputs, runEstimateModel } from "./calculator";
import { type Day, dayFromIso, dayFromYmd, ymd } from "./days";
import { type ModelSettings, modelPrices } from "./model";
import type { PriceLookup } from "./prices";
import { projectionEndDay } from "./projection";
import type { PayFrequency } from "./types";

export const SATS_PER_BTC = 100_000_000;

// ---- Setups --------------------------------------------------------------------------

/** Everything about a person except income and spending (from the calculator form). */
export interface SensBase {
  switchDay: Day;
  frequency: PayFrequency;
  startCashUsd: number;
  cashBufferUsd: number;
  startBtc: number;
  /** null = BTC's close on the switch date. */
  startBtcCostPerBtc: number | null;
}

/** Spending: a saving rate (fraction of take-home, can be negative) or fixed monthly expenses. */
export type Flow = { kind: "rate"; rate: number } | { kind: "fixed"; monthlyUsd: number };

/** One point of the analysis: a flat yearly take-home income (grown by the raise in the projection) and a flow. */
export interface SensPoint {
  incomeUsd: number;
  flow: Flow;
}

export function calculatorInputs(base: SensBase, point: SensPoint): CalculatorInputs {
  return {
    ...base,
    yearlyIncomeUsd: point.incomeUsd,
    monthlyExpensesUsd: point.flow.kind === "fixed" ? point.flow.monthlyUsd : 0,
    savingRate: point.flow.kind === "rate" ? point.flow.rate : null,
  };
}

// ---- Target date -----------------------------------------------------------------------

/** "today" (the newest real close) or the end of a calendar year (projected when it's in the future). */
export type Target = "today" | number;

export function targetDay(target: Target, today: Day): Day {
  if (target === "today") return today;
  return Math.max(dayFromYmd(target, 11, 31), today);
}

/** Whole projection years needed to reach `day` (0 for today or earlier). */
export function yearsToCover(day: Day, today: Day): number {
  let years = 0;
  while (projectionEndDay(today, years) < day) years++;
  return years;
}

/**
 * The settings, with a projection at least long enough for `day`. The run
 * itself stops at `day` (RunOptions.endDay), and the price path is the
 * same as the calculator's: a longer horizon doesn't change earlier prices.
 */
export function settingsCovering(settings: ModelSettings, day: Day, today: Day): ModelSettings {
  const years = Math.max(settings.projection.years, yearsToCover(day, today));
  return years === settings.projection.years ? settings : { ...settings, projection: { ...settings.projection, years } };
}

// ---- One evaluation ----------------------------------------------------------------------

/** What the analysis reads from one run, at the target date. */
export interface Outcome {
  /** Bitcoin Standard net worth after tax (before tax when taxes are off), USD. Negative = debt. */
  netWorthUsd: number;
  /** BTC held. */
  btc: number;
  /** BTC price at the target (real or assumed). */
  btcUsd: number;
  /** The dollars baseline's net worth, USD. */
  dollarsUsd: number;
  /** First day BTC ran out and the Bitcoin Standard went into debt (on or before the target), or null. */
  ranOutDay: Day | null;
  /** The lot method used ("fifo" / "hifo"...; the winner with Best). */
  method: string;
}

/** Projected price lookups by settings: building one walks every future day, so each is made once. */
export type PriceCache = Map<string, PriceLookup>;

const MAX_CACHED_PATHS = 12;

function pricesFor(history: PriceLookup, settings: ModelSettings, cache: PriceCache): PriceLookup {
  const p = settings.projection;
  if (p.years <= 0) return history;
  const key = JSON.stringify([history.lastDay, p.years, p.scenario, p.cagr, p.cycle, p.shock, p.overrides]);
  let lookup = cache.get(key);
  if (!lookup) {
    lookup = modelPrices(history, p);
    if (cache.size >= MAX_CACHED_PATHS) cache.delete(cache.keys().next().value!);
    cache.set(key, lookup);
  }
  return lookup;
}

/**
 * Run the full model (taxes, lot method, buffer, projection) for one point
 * and read it at `target`. null when the switch date is after the target.
 * `settings` must already cover the target (settingsCovering).
 */
export function evaluate(base: SensBase, point: SensPoint, settings: ModelSettings, target: Day, history: PriceLookup, cache: PriceCache): Outcome | null {
  if (base.switchDay > target || base.switchDay < history.firstDay) return null;
  const run = runEstimateModel(calculatorInputs(base, point), settings, history, {
    endDay: target,
    prices: pricesFor(history, settings, cache),
    keepSeries: false,
  });
  const end = run.result.projection ?? run.result.summary;
  return {
    netWorthUsd: run.taxed ? end.afterTaxNetWorthUsd : end.standard.netWorthUsd,
    btc: end.standard.btc,
    btcUsd: end.btcUsd,
    dollarsUsd: end.dollars.netWorthUsd,
    ranOutDay: end.btcRanOutDay,
    method: run.method,
  };
}

// ---- Metrics ---------------------------------------------------------------------------------

export type Metric = "usd" | "sats" | "btc";

export const METRICS: { value: Metric; label: string }[] = [
  { value: "usd", label: "Net worth ($)" },
  { value: "sats", label: "Net worth (sats)" },
  { value: "btc", label: "BTC held" },
];

/**
 * The number a heatmap cell shows. vsDollars: the Bitcoin Standard minus
 * staying in dollars (for "BTC held", that difference in BTC at the target's price).
 */
export function metricValue(o: Outcome, metric: Metric, vsDollars: boolean): number {
  const usd = vsDollars ? o.netWorthUsd - o.dollarsUsd : o.netWorthUsd;
  if (metric === "usd") return usd;
  if (metric === "sats") return (usd / o.btcUsd) * SATS_PER_BTC;
  return vsDollars ? usd / o.btcUsd : o.btc;
}

// ---- Grid --------------------------------------------------------------------------------------

const NICE = [1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4, 4.5, 5, 6, 7, 8, 9];

/** The "nice" number (1, 1.25, 1.5 ... 9 x 10^k) closest to x on a log scale. */
export function niceRound(x: number): number {
  if (!(x > 0)) return 0;
  const k = Math.floor(Math.log10(x));
  const candidates = [...NICE.map((n) => n * 10 ** k), 10 ** (k + 1)];
  let best = candidates[0];
  for (const c of candidates) if (Math.abs(Math.log(c / x)) < Math.abs(Math.log(best / x))) best = c;
  return Math.round(best);
}

/** About `count` log-spaced, nicely rounded incomes from min to max (both included), ascending, no repeats. */
export function incomeSteps(min: number, max: number, count = 16): number[] {
  if (!(min > 0) || !(max > min) || count < 2) return min > 0 ? [Math.round(min)] : [];
  const out = new Set<number>([Math.round(min)]);
  for (let i = 1; i < count - 1; i++) {
    const v = niceRound(min * (max / min) ** (i / (count - 1)));
    if (v > min && v < max) out.add(v);
  }
  out.add(Math.round(max));
  return [...out].sort((a, b) => a - b);
}

/** Saving rates (fractions) from minPct to maxPct in stepPct steps, ascending; maxPct is always included. */
export function rateSteps(minPct: number, maxPct: number, stepPct: number): number[] {
  if (!(stepPct > 0) || maxPct < minPct) return [];
  const out: number[] = [];
  for (let i = 0; ; i++) {
    const pct = Math.round((minPct + i * stepPct) * 1000) / 1000;
    if (pct > maxPct + 1e-9) break;
    out.push(pct / 100);
    if (out.length > 400) break;
  }
  if (Math.abs(out[out.length - 1] * 100 - maxPct) > 1e-9) out.push(maxPct / 100);
  return out;
}

export interface GridCell {
  col: number;
  row: number;
  /** 0 = the coarse first pass (every other income and rate, plus the edges), 1 = the rest. */
  phase: 0 | 1;
}

/** Every cell of a cols x rows grid, coarse pass first (so a rough map appears quickly). */
export function gridOrder(cols: number, rows: number): GridCell[] {
  const coarse = (i: number, n: number) => i % 2 === 0 || i === n - 1;
  const first: GridCell[] = [];
  const rest: GridCell[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      (coarse(col, cols) && coarse(row, rows) ? first : rest).push({ col, row, phase: coarse(col, cols) && coarse(row, rows) ? 0 : 1 });
    }
  }
  return [...first, ...rest];
}

// ---- Bisection ------------------------------------------------------------------------------------

/**
 * The smallest x in (lo, hi] with ok(x), to within `tol`, given ok(lo) is
 * false and ok(hi) is true (the caller checked). Returns that x (always an
 * x where ok was true) and how many times ok was called.
 */
export function bisect(ok: (x: number) => boolean, lo: number, hi: number, tol: number, maxIter = 60): { x: number; evaluations: number } {
  let evaluations = 0;
  for (let i = 0; i < maxIter && hi - lo > tol; i++) {
    const mid = (lo + hi) / 2;
    evaluations++;
    if (ok(mid)) hi = mid;
    else lo = mid;
  }
  return { x: hi, evaluations };
}

// ---- Tipping point ------------------------------------------------------------------------------------

/** Where a column of the grid (one income, rates ascending) stops running out of BTC. */
export interface ColumnScan {
  /** "between": flips inside the grid; "always": no debt even at the lowest rate; "never": debt even at the highest. */
  status: "between" | "always" | "never";
  /** "between": the highest rate with debt and the lowest rate from which there's never debt again. */
  lo?: number;
  hi?: number;
  /** A rate without debt below one with debt (more saving made it worse somewhere). */
  nonMonotonic: boolean;
}

/** `debt[i]` for `rates[i]` (ascending; null cells are skipped). The threshold is where debt stops for good. */
export function scanColumn(rates: number[], debt: (boolean | null)[]): ColumnScan {
  const idx = rates.map((_, i) => i).filter((i) => debt[i] !== null && debt[i] !== undefined);
  if (idx.length === 0) return { status: "never", nonMonotonic: false };
  // k = first position (in idx) from which every cell is debt-free.
  let k = idx.length;
  while (k > 0 && !debt[idx[k - 1]]) k--;
  const nonMonotonic = idx.slice(0, k).some((i) => !debt[i]);
  if (k === 0) return { status: "always", nonMonotonic };
  if (k === idx.length) return { status: "never", nonMonotonic };
  return { status: "between", lo: rates[idx[k - 1]], hi: rates[idx[k]], nonMonotonic };
}

/** The lowest and highest saving rates the calculator accepts (form.ts SAVING_RATE_LIMITS), as fractions. */
export const RATE_FLOOR = -2;
export const RATE_CEILING = 1;

export interface KnifeEdge {
  /** Net worth (after tax) 1 percentage point below and above the tipping point, USD. */
  belowUsd: number;
  aboveUsd: number;
  /** (above - below) / 2: dollars per percentage point of saving rate around the tipping point. */
  perPointUsd: number;
}

export interface TippingResult {
  /** "between": `rate` is the tipping point; "always": no debt even at -200%; "never": debt even saving 100%. */
  status: "between" | "always" | "never";
  /** Lowest saving rate (fraction, to 0.1 point) with no debt through the target. */
  rate: number | null;
  nonMonotonic: boolean;
  knife: KnifeEdge | null;
  evaluations: number;
}

/**
 * The tipping point for one income: from the grid's column (or, without one,
 * by sampling `rates` here), then bisection to `tol` (0.1 percentage point).
 * Outside the grid it keeps looking down to -200% and up to 100%.
 */
export function tippingPoint(
  debtAt: (rate: number) => boolean,
  valueAt: (rate: number) => number,
  rates: number[],
  debt: (boolean | null)[] | null,
  options: { tol?: number; knife?: boolean } = {},
): TippingResult {
  const tol = options.tol ?? 0.001;
  let evaluations = 0;
  const isDebt = (r: number) => {
    evaluations++;
    return debtAt(r);
  };
  const column = debt ?? rates.map(isDebt);
  const scan = scanColumn(rates, column);
  let lo: number | null = null;
  let hi: number | null = null;
  let status: TippingResult["status"] = scan.status;
  if (scan.status === "between") [lo, hi] = [scan.lo!, scan.hi!];
  else if (scan.status === "always") {
    const lowest = Math.min(...rates);
    if (lowest > RATE_FLOOR && isDebt(RATE_FLOOR)) [lo, hi, status] = [RATE_FLOOR, lowest, "between"];
  } else {
    const highest = Math.max(...rates);
    if (highest < RATE_CEILING && !isDebt(RATE_CEILING)) [lo, hi, status] = [highest, RATE_CEILING, "between"];
  }
  if (lo === null || hi === null) return { status, rate: null, nonMonotonic: scan.nonMonotonic, knife: null, evaluations };

  const found = bisect((r) => !isDebt(r), lo, hi, tol);
  const rate = Math.round(found.x * 10_000) / 10_000;
  let knife: KnifeEdge | null = null;
  if (options.knife !== false) {
    const belowUsd = valueAt(rate - 0.01);
    const aboveUsd = valueAt(rate + 0.01);
    evaluations += 2;
    knife = { belowUsd, aboveUsd, perPointUsd: (aboveUsd - belowUsd) / 2 };
  }
  return { status, rate, nonMonotonic: scan.nonMonotonic, knife, evaluations };
}

// ---- Goal solver -----------------------------------------------------------------------------------------

export type Goal = { kind: "btc"; amount: number } | { kind: "usd"; amount: number };

/** What a goal measures: BTC held, or after-tax net worth in USD. */
export const goalValue = (o: Outcome, goal: Goal) => (goal.kind === "btc" ? o.btc : o.netWorthUsd);

export interface SolveResult {
  /**
   * solved: `value` is the least income / saving rate that reaches the goal;
   * already: reached even at the lowest value searched (your starting money is enough);
   * infeasible: not reached anywhere in the search range (`best` = the most reached);
   * n/a: can't be evaluated (switch date after the target).
   */
  status: "solved" | "already" | "infeasible" | "n/a";
  value: number | null;
  outcome: Outcome | null;
  best: { value: number; achieved: number } | null;
  /** The samples went down somewhere as the input went up (the answer is the first crossing). */
  nonMonotonic: boolean;
  evaluations: number;
}

/**
 * The least x (searching `samples`, ascending, then bisecting inside the
 * first bracket that crosses) with goalValue(f(x)) >= goal.amount.
 */
export function solveGoal(f: (x: number) => Outcome | null, goal: Goal, samples: number[], tol: (x: number) => number): SolveResult {
  let evaluations = 0;
  const at = (x: number) => {
    evaluations++;
    return f(x);
  };
  const points: { x: number; o: Outcome; v: number }[] = [];
  for (const x of samples) {
    const o = at(x);
    if (o) points.push({ x, o, v: goalValue(o, goal) });
  }
  if (points.length === 0) return { status: "n/a", value: null, outcome: null, best: null, nonMonotonic: false, evaluations };
  // Non-monotonic: a drop of more than 0.1% (or a sat / a dollar) between consecutive samples.
  const nonMonotonic = points.some((p, i) => i > 0 && p.v < points[i - 1].v - Math.max(Math.abs(points[i - 1].v) * 0.001, goal.kind === "btc" ? 1e-8 : 1));
  const i = points.findIndex((p) => p.v >= goal.amount);
  if (i === -1) {
    const top = points.reduce((a, b) => (b.v > a.v ? b : a));
    return { status: "infeasible", value: null, outcome: top.o, best: { value: top.x, achieved: top.v }, nonMonotonic, evaluations };
  }
  if (i === 0) return { status: "already", value: points[0].x, outcome: points[0].o, best: null, nonMonotonic, evaluations };
  let hiOutcome = points[i].o;
  const found = bisect(
    (x) => {
      const o = at(x);
      if (o && goalValue(o, goal) >= goal.amount) {
        hiOutcome = o;
        return true;
      }
      return false;
    },
    points[i - 1].x,
    points[i].x,
    tol(points[i].x),
  );
  // bisect returns an x where the goal held; hiOutcome is the outcome at the last such x.
  return { status: "solved", value: found.x, outcome: hiOutcome, best: null, nonMonotonic, evaluations };
}

/** Incomes tried before bisecting: $0 to $5M a year. */
export const INCOME_SAMPLES = [0, 5_000, 10_000, 20_000, 30_000, 50_000, 75_000, 100_000, 150_000, 200_000, 300_000, 500_000, 750_000, 1_000_000, 2_000_000, 5_000_000];
/** Saving rates tried before bisecting: -100% to 100% in 10-point steps. */
export const RATE_SAMPLES = Array.from({ length: 21 }, (_, i) => Math.round((i - 10) * 10) / 100);

// ---- Entry points ------------------------------------------------------------------------------------------

export interface EntryPoint {
  id: string;
  label: string;
  day: Day;
  kind: "date" | "peak" | "bottom" | "today";
}

/** The day of the highest / lowest close in [from, to] (the first one on ties), or null outside the history. */
export function extremeDay(prices: PriceLookup, from: Day, to: Day, kind: "max" | "min"): Day | null {
  const a = Math.max(from, prices.firstDay);
  const b = Math.min(to, prices.lastDay);
  if (a > b) return null;
  let best = a;
  for (let d = a + 1; d <= b; d++) {
    const p = prices.closeOn(d);
    if (kind === "max" ? p > prices.closeOn(best) : p < prices.closeOn(best)) best = d;
  }
  return best;
}

/**
 * Switch dates worth comparing: fixed dates and the cycle peaks and bottoms
 * read from the actual closes (a peak or bottom needs its whole year in the
 * history), plus today (projection only).
 */
export function entryPoints(prices: PriceLookup): EntryPoint[] {
  const yearSpan = (y: number): [Day, Day] => [dayFromYmd(y, 0, 1), dayFromYmd(y, 11, 31)];
  const fullYear = (y: number) => yearSpan(y)[0] >= prices.firstDay && yearSpan(y)[1] <= prices.lastDay;
  const out: EntryPoint[] = [];
  const date = (id: string, label: string, iso: string) => {
    const day = dayFromIso(iso)!;
    if (day >= prices.firstDay && day <= prices.lastDay) out.push({ id, label, day, kind: "date" });
  };
  const extreme = (id: string, label: string, year: number, kind: "max" | "min") => {
    if (!fullYear(year)) return;
    const day = extremeDay(prices, ...yearSpan(year), kind);
    if (day !== null) out.push({ id, label, day, kind: kind === "max" ? "peak" : "bottom" });
  };
  date("2016", "Jan 2016", "2016-01-01");
  extreme("peak2017", "2017 peak", 2017, "max");
  extreme("bottom2018", "2018 bottom", 2018, "min");
  date("2020", "Jan 2020", "2020-01-01");
  extreme("peak2021", "2021 peak", 2021, "max");
  extreme("bottom2022", "2022 bottom", 2022, "min");
  date("2024", "Jan 2024", "2024-01-01");
  out.push({ id: "today", label: "Today", day: prices.lastDay, kind: "today" });
  return out;
}

/** The 1st of every month from the first full month of history to `lastDay` (switch dates for the line chart). */
export function monthlySwitchDays(prices: PriceLookup, lastDay: Day): Day[] {
  const first = ymd(prices.firstDay);
  const y = first.year;
  let m = first.month + (first.date === 1 ? 0 : 1);
  const out: Day[] = [];
  for (;;) {
    const day = dayFromYmd(y, m, 1); // month overflow rolls into the next year
    if (day > lastDay) break;
    out.push(day);
    m++;
  }
  return out;
}

// ---- Tasks (what a worker runs) ------------------------------------------------------------------------------

export type SensTask =
  /** Evaluate many points (heatmap cells, line chart points). Each job can have its own base (switch date). */
  | { kind: "eval"; settings: ModelSettings; target: Day; jobs: { base: SensBase; point: SensPoint }[] }
  /** The tipping point of one income (with the grid's column when there is one). */
  | { kind: "tipping"; settings: ModelSettings; target: Day; base: SensBase; incomeUsd: number; rates: number[]; debt: (boolean | null)[] | null; knife: boolean }
  /** Income needed for a goal, at a saving rate or fixed expenses. */
  | { kind: "solveIncome"; settings: ModelSettings; target: Day; base: SensBase; flow: Flow; goal: Goal }
  /** Saving rate needed for a goal, at an income. */
  | { kind: "solveRate"; settings: ModelSettings; target: Day; base: SensBase; incomeUsd: number; goal: Goal };

export type SensTaskResult<T extends SensTask> = T extends { kind: "eval" }
  ? (Outcome | null)[]
  : T extends { kind: "tipping" }
    ? TippingResult
    : SolveResult;

/** Income tolerance for the solver: $10, or 0.05% of the bracket's top. */
const incomeTol = (x: number) => Math.max(10, x * 0.0005);

export function runSensTask<T extends SensTask>(task: T, history: PriceLookup, cache: PriceCache): SensTaskResult<T> {
  const t = task as SensTask;
  const ev = (base: SensBase, point: SensPoint) => evaluate(base, point, t.settings, t.target, history, cache);
  switch (t.kind) {
    case "eval":
      return t.jobs.map((j) => ev(j.base, j.point)) as SensTaskResult<T>;
    case "tipping": {
      const at = (rate: number) => ev(t.base, { incomeUsd: t.incomeUsd, flow: { kind: "rate", rate } });
      return tippingPoint(
        (r) => (at(r)?.ranOutDay ?? null) !== null,
        (r) => at(r)?.netWorthUsd ?? NaN,
        t.rates,
        t.debt,
        { knife: t.knife },
      ) as SensTaskResult<T>;
    }
    case "solveIncome":
      return solveGoal((x) => ev(t.base, { incomeUsd: x, flow: t.flow }), t.goal, INCOME_SAMPLES, incomeTol) as SensTaskResult<T>;
    case "solveRate":
      return solveGoal((r) => ev(t.base, { incomeUsd: t.incomeUsd, flow: { kind: "rate", rate: r } }), t.goal, RATE_SAMPLES, () => 0.0005) as SensTaskResult<T>;
  }
}
