/**
 * Forward projection: made-up future BTC prices so the engine can keep
 * running past today. These are ASSUMPTIONS, not forecasts.
 *
 *   conservative / base / optimistic   a smooth compound annual growth
 *                                      rate (CAGR) from today's price
 *   4-year cycle                       a stylized halving cycle: a trend
 *                                      CAGR times a repeating boom-bust
 *                                      shape anchored on the April 2024
 *                                      halving (peak ~1.4 years after each
 *                                      halving, trough ~2.5 years after);
 *                                      peak, drawdown, length and phase
 *                                      are adjustable (CycleParams)
 *
 * On top of a scenario, the projection lab adds a stress shock (Shock) and
 * typed year-end prices (overrides): see buildPricePath.
 *
 * Every path starts exactly at today's close, so there is no jump at
 * "today". The engine only sees a longer PriceLookup (withProjection).
 */
import { addMonthsClamped, type Day, dayFromIso, dayFromYmd, ymd } from "./days";
import type { PriceLookup } from "./prices";

export type ScenarioKey = "conservative" | "base" | "optimistic" | "cycle";

export const SCENARIOS: { key: ScenarioKey; label: string; defaultCagrPct: number; hint: string }[] = [
  { key: "conservative", label: "Conservative", defaultCagrPct: 10, hint: "BTC grows 10% a year" },
  { key: "base", label: "Base", defaultCagrPct: 25, hint: "BTC grows 25% a year" },
  { key: "optimistic", label: "Optimistic", defaultCagrPct: 40, hint: "BTC grows 40% a year" },
  { key: "cycle", label: "4-year cycle", defaultCagrPct: 20, hint: "a 20%/yr trend with halving-cycle booms and busts" },
];

/** The April 2024 halving (block 840,000), the cycle's anchor. */
export const HALVING_ANCHOR: Day = dayFromIso("2024-04-20")!;
/** One cycle = 4 years. */
export const CYCLE_DAYS = 1461;
const DAYS_PER_YEAR = 365.25;

/**
 * The 4-year cycle's shape, adjustable in the projection lab. The price
 * relative to the trend moves, within one cycle (measured from a peak):
 *
 *   peak (peakMultiple) -> trough (peak x (1 - drawdown)) 27% of a cycle
 *   later -> back to the trend 65% of the way -> the next peak.
 *
 * Segments are smoothly interpolated (cosine, in log space). The defaults
 * reproduce the original stylized halving cycle: 1.8x the trend about 17
 * months after each halving, 0.6x (-67% from the peak) about 2.5 years after.
 */
export interface CycleParams {
  /** Price / trend at each peak, >= 1. */
  peakMultiple: number;
  /** Fall from peak to trough, as a fraction (0.667 = -66.7%). */
  drawdown: number;
  /** Peak to peak, in years. */
  lengthYears: number;
  /** The day of some peak (e.g. the next one); null = the halving schedule (Sep 2025, 2029, ...). */
  peakDay: Day | null;
}

// drawdown 66.7%: 1.8x -> 0.6x the trend (to the 0.1%, so the lab can show it as "66.7").
export const DEFAULT_CYCLE: CycleParams = { peakMultiple: 1.8, drawdown: 0.667, lengthYears: 4, peakDay: null };

/** The halving schedule's peaks: 35% of a cycle after the anchor (Sep 13, 2025, then every 4 years). */
export const HALVING_PEAK_DAY = HALVING_ANCHOR + 0.35 * CYCLE_DAYS;
/** Where a peak falls in a year chosen in the lab ("next peak in 2029" = Sep 13, 2029), like the halving schedule. */
export const peakDayInYear = (year: number): Day => dayFromYmd(year, 8, 13);

/** The first cycle peak after `day` (fractional days are fine). */
export function nextPeakAfter(day: Day, cycle: CycleParams = DEFAULT_CYCLE): Day {
  const len = cycle.lengthYears * DAYS_PER_YEAR;
  const ref = cycle.peakDay ?? HALVING_PEAK_DAY;
  return ref + Math.ceil((day - ref) / len) * len;
}

/** Log of the cycle multiple at a day. */
export function cycleLog(day: Day, cycle: CycleParams = DEFAULT_CYCLE): number {
  const len = Math.abs(cycle.lengthYears - 4) < 1e-9 ? CYCLE_DAYS : cycle.lengthYears * DAYS_PER_YEAR;
  const ref = cycle.peakDay ?? HALVING_PEAK_DAY;
  const phase = ((((day - ref) / len) % 1) + 1) % 1;
  const peak = Math.max(cycle.peakMultiple, 1);
  const trough = peak * (1 - Math.min(Math.max(cycle.drawdown, 0), 0.99));
  // Back to the trend between trough and peak, if the trend lies between them.
  const mid = trough < 1 && 1 < peak ? 1 : Math.sqrt(peak * trough);
  const shape: [number, number][] = [
    [0, peak],
    [0.27, trough],
    [0.65, mid],
    [1, peak],
  ];
  for (let i = 1; i < shape.length; i++) {
    const [p1, m1] = shape[i];
    if (phase <= p1) {
      const [p0, m0] = shape[i - 1];
      const t = (phase - p0) / (p1 - p0);
      const ease = (1 - Math.cos(Math.PI * t)) / 2;
      return Math.log(m0) + (Math.log(m1) - Math.log(m0)) * ease;
    }
  }
  return Math.log(peak);
}

/** The cycle multiple (vs. the trend) at a day, e.g. 1.8 at the peak. */
export const cycleMultiple = (day: Day, cycle: CycleParams = DEFAULT_CYCLE) => Math.exp(cycleLog(day, cycle));

/**
 * A price path starting at (fromDay, fromPrice): price on any later day.
 * `cagr` is a fraction (0.25 = 25% a year).
 */
export function pricePath(
  scenario: ScenarioKey,
  cagr: number,
  fromDay: Day,
  fromPrice: number,
  cycle: CycleParams = DEFAULT_CYCLE,
): (day: Day) => number {
  const growth = Math.log(1 + cagr) / DAYS_PER_YEAR; // per day, continuous
  if (scenario !== "cycle") return (day) => fromPrice * Math.exp(growth * (day - fromDay));
  const startLog = cycleLog(fromDay, cycle);
  return (day) => fromPrice * Math.exp(growth * (day - fromDay) + cycleLog(day, cycle) - startLog);
}

// ---- Stress shocks and price overrides (the projection lab) ------------------

/**
 * A stress test on the price path, starting today; afterwards the scenario
 * resumes from wherever the shock left the price.
 *   drop    a log-linear move of `pct` % over `months` months (-80 over 12)
 *   flat    no change for `years` years
 *   replay  BTC's real day-by-day moves between two past dates, from today
 *           (2021-11-08 -> 2022-12-31 = "repeat 2022")
 */
export type Shock =
  | { kind: "drop"; pct: number; months: number }
  | { kind: "flat"; years: number }
  | { kind: "replay"; from: string; to: string };

/** Everything that shapes the assumed BTC price path. */
export interface PathSpec {
  scenario: ScenarioKey;
  /** Yearly growth (the trend, for the cycle), as a fraction. */
  cagr: number;
  cycle: CycleParams;
  shock: Shock | null;
  /** Typed prices: calendar year -> BTC price (USD) at the end of that year (see yearEndDay). */
  overrides: Record<number, number>;
}

/** The day a year's row stands for: Dec 31, or the projection's last day in its final year. */
export const yearEndDay = (year: number, endDay: Day): Day => Math.min(dayFromYmd(year, 11, 31), endDay);

/** The years with a row in the assumed-price table: each year-end after `today`, up to `endDay`. */
export function projectionYears(today: Day, endDay: Day): number[] {
  const years: number[] = [];
  for (let y = ymd(today).year; y <= ymd(endDay).year; y++) if (yearEndDay(y, endDay) > today) years.push(y);
  return years;
}

/** Shock length in days and its multiplier k days after today (1 at k = 0). */
function shockCurve(shock: Shock, history: PriceLookup | null): { days: number; at: (k: number) => number } | null {
  if (shock.kind === "drop") {
    const days = Math.max(Math.round((shock.months / 12) * DAYS_PER_YEAR), 1);
    const total = Math.log(Math.max(1 + shock.pct / 100, 1e-6));
    return { days, at: (k) => Math.exp((total * Math.min(k, days)) / days) };
  }
  if (shock.kind === "flat") return { days: Math.max(Math.round(shock.years * DAYS_PER_YEAR), 1), at: () => 1 };
  const from = dayFromIso(shock.from);
  const to = dayFromIso(shock.to);
  if (!history || from === null || to === null || to <= from || from < history.firstDay || to > history.lastDay) return null;
  const base = history.closeOn(from);
  return { days: to - from, at: (k) => history.closeOn(from + Math.min(Math.round(k), to - from)) / base };
}

/** The scenario path with the shock (if any) applied: no overrides yet. */
function shockedPath(spec: PathSpec, today: Day, todayPrice: number, history: PriceLookup | null): (day: Day) => number {
  const base = pricePath(spec.scenario, spec.cagr, today, todayPrice, spec.cycle);
  const curve = spec.shock ? shockCurve(spec.shock, history) : null;
  if (!curve) return base;
  const endOfShock = today + curve.days;
  const level = todayPrice * curve.at(curve.days);
  const baseAtEnd = base(endOfShock);
  return (day) => (day <= endOfShock ? todayPrice * curve.at(day - today) : (level * base(day)) / baseAtEnd);
}

/**
 * The assumed BTC price on every day after `today`: the scenario, then the
 * shock, then the typed overrides. An override is an anchor: the path is
 * bent to pass exactly through it, with the correction (in log space)
 * interpolated linearly between today (no correction) and the anchors, and
 * held after the last one. For the smooth scenarios that makes the curve
 * log-linear between anchors; after the last anchor it grows at the
 * scenario's rate again. Overrides for years outside the projection are ignored.
 */
export function buildPricePath(
  spec: PathSpec,
  today: Day,
  todayPrice: number,
  endDay: Day,
  history: PriceLookup | null = null,
): (day: Day) => number {
  const shocked = shockedPath(spec, today, todayPrice, history);
  const anchors: [Day, number][] = [[today, 0]];
  for (const year of projectionYears(today, endDay)) {
    const price = spec.overrides[year];
    if (price === undefined || !(price > 0)) continue;
    const day = yearEndDay(year, endDay);
    anchors.push([day, Math.log(price / shocked(day))]);
  }
  if (anchors.length === 1) return shocked;
  return (day) => {
    let c = anchors[anchors.length - 1][1];
    for (let i = 1; i < anchors.length; i++) {
      const [d1, c1] = anchors[i];
      if (day <= d1) {
        const [d0, c0] = anchors[i - 1];
        c = c0 + ((c1 - c0) * (day - d0)) / (d1 - d0);
        break;
      }
    }
    return shocked(day) * Math.exp(c);
  };
}

export interface AssumedPriceRow {
  year: number;
  day: Day;
  /** The price used (an override, or the generated path). */
  priceUsd: number;
  /** The scenario + shock without any override (what "reset row" goes back to). */
  generatedUsd: number;
  /** vs. the previous row (the first row: vs. today's price), as a fraction. */
  change: number;
  overridden: boolean;
}

/** The assumed-price table: one row per year-end of the projection. */
export function assumedPriceRows(
  spec: PathSpec,
  today: Day,
  todayPrice: number,
  endDay: Day,
  history: PriceLookup | null = null,
): AssumedPriceRow[] {
  const path = buildPricePath(spec, today, todayPrice, endDay, history);
  const generated = buildPricePath({ ...spec, overrides: {} }, today, todayPrice, endDay, history);
  let prev = todayPrice;
  return projectionYears(today, endDay).map((year) => {
    const day = yearEndDay(year, endDay);
    const priceUsd = path(day);
    const row = {
      year,
      day,
      priceUsd,
      generatedUsd: generated(day),
      change: priceUsd / prev - 1,
      overridden: spec.overrides[year] !== undefined && spec.overrides[year] > 0,
    };
    prev = priceUsd;
    return row;
  });
}

/** Last day of a projection `years` years after `lastDay` (same day of the month, clamped). */
export function projectionEndDay(lastDay: Day, years: number): Day {
  return addMonthsClamped(lastDay, Math.round(years * 12));
}

/**
 * The real price history followed by a projected path up to `endDay`.
 * `lastDay` of the result is endDay; `historicalLastDay` is the real one.
 */
export function withProjection(
  history: PriceLookup,
  endDay: Day,
  path: (day: Day) => number,
): PriceLookup & { historicalLastDay: Day } {
  const histLast = history.lastDay;
  const future = new Float64Array(Math.max(endDay - histLast, 0));
  for (let i = 0; i < future.length; i++) future[i] = path(histLast + 1 + i);
  return {
    firstDay: history.firstDay,
    lastDay: Math.max(endDay, histLast),
    historicalLastDay: histLast,
    closeOn(day) {
      if (day <= histLast) return history.closeOn(day);
      if (day > endDay) throw new RangeError(`No projected BTC price for day ${day}`);
      return future[day - histLast - 1];
    },
  };
}
