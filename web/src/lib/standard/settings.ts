/**
 * The settings shared by both calculator modes: taxes, lot method and the
 * forward projection. Kept as the raw text typed (like form.ts) and parsed
 * into ModelSettings on every change. Pure functions, tested in settings.test.ts.
 */
import { parseAmount } from "./form";
import type { LotMethod, ModelSettings } from "./model";
import { DEFAULT_CYCLE, peakDayInYear, SCENARIOS, type ScenarioKey, type Shock } from "./projection";
import type { FilingStatus } from "./tax";

export type TaxMode = "brackets" | "flat" | "none";

export interface SettingsValues {
  taxMode: TaxMode;
  filingStatus: FilingStatus;
  /** Other taxable income per year, USD. */
  otherIncome: string;
  /** Percentages, e.g. "5" = 5%. */
  stateRate: string;
  niit: boolean;
  flatShort: string;
  flatLong: string;
  lotMethod: LotMethod;
  /** Projection length in years, "0" = off. */
  horizon: string;
  scenario: ScenarioKey;
  /** Yearly BTC growth per scenario, %. */
  cagr: Record<ScenarioKey, string>;
  raise: string;
  inflation: string;
  /** 4-year cycle shape (the "cycle" scenario): peak / trend (e.g. "1.8"), peak-to-trough fall %, years per cycle. */
  cyclePeak: string;
  cycleDrawdown: string;
  cycleLength: string;
  /** Year of the next cycle peak; "" = the halving schedule. */
  nextPeak: string;
  /** Typed BTC prices at year ends: year -> price as typed. */
  overrides: Record<number, string>;
  /** A stress test on the price path (see projection.ts, Shock); null = none. */
  shock: Shock | null;
  /** Future expenses change from today on, % ("50" = +50%). */
  expenseChange: string;
}

export const DEFAULT_SETTINGS_VALUES: SettingsValues = {
  taxMode: "brackets",
  filingStatus: "single",
  otherIncome: "60000",
  stateRate: "0",
  niit: true,
  flatShort: "30",
  flatLong: "15",
  lotMethod: "best",
  horizon: "10",
  scenario: "base",
  cagr: Object.fromEntries(SCENARIOS.map((s) => [s.key, String(s.defaultCagrPct)])) as Record<ScenarioKey, string>,
  raise: "3",
  inflation: "3",
  cyclePeak: "1.8",
  cycleDrawdown: "66.7",
  cycleLength: "4",
  nextPeak: "",
  overrides: {},
  shock: null,
  expenseChange: "0",
};

/** Limits of the lab's inputs (sliders use the same ones). */
export const LIMITS = {
  cagr: [-50, 200],
  raise: [-20, 50],
  inflation: [-5, 50],
  cyclePeak: [1, 10],
  cycleDrawdown: [0, 95],
  cycleLength: [2, 8],
  expenseChange: [-90, 500],
  stateRate: [0, 20],
  flatRate: [0, 100],
} as const satisfies Record<string, readonly [number, number]>;

export const MAX_HORIZON_YEARS = 30;

export const FILING_STATUSES: { value: FilingStatus; label: string }[] = [
  { value: "single", label: "Single" },
  { value: "mfj", label: "Married filing jointly" },
  { value: "hoh", label: "Head of household" },
];

export const TAX_MODES: { value: TaxMode; label: string }[] = [
  { value: "brackets", label: "Brackets" },
  { value: "flat", label: "Flat rate" },
  { value: "none", label: "No taxes" },
];

export const LOT_METHODS: { value: LotMethod; label: string }[] = [
  { value: "best", label: "Best" },
  { value: "fifo", label: "FIFO" },
  { value: "hifo", label: "HIFO" },
  { value: "lifo", label: "LIFO" },
];

/** "5" / "5%" / "-2.5" -> 0.05 / 0.05 / -0.025, or null outside [min, max] (in %). */
export function parsePercent(input: string, minPct: number, maxPct: number): number | null {
  const cleaned = input.replace(/[%\s]/g, "");
  if (cleaned === "") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= minPct && n <= maxPct ? n / 100 : null;
}

export type SettingsErrors = Partial<
  Record<
    | "otherIncome"
    | "stateRate"
    | "flatShort"
    | "flatLong"
    | "horizon"
    | "cagr"
    | "raise"
    | "inflation"
    | "cyclePeak"
    | "cycleDrawdown"
    | "cycleLength"
    | "nextPeak"
    | "expenseChange"
    | `override-${number}`,
    string
  >
>;

/** A plain number in [min, max], or null. */
export function parseNumber(input: string, min: number, max: number): number | null {
  const cleaned = input.replace(/[x×,\s]/gi, "");
  if (cleaned === "") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

export function parseSettings(v: SettingsValues): { settings: ModelSettings | null; errors: SettingsErrors } {
  const errors: SettingsErrors = {};
  const pct = (key: keyof SettingsErrors, text: string, min: number, max: number) => {
    const n = parsePercent(text, min, max);
    if (n === null) errors[key] = `Enter a % from ${min} to ${max}.`;
    return n ?? 0;
  };

  let tax: ModelSettings["tax"] = null;
  if (v.taxMode !== "none") {
    const otherIncomeUsd = parseAmount(v.otherIncome);
    if (otherIncomeUsd === null) errors.otherIncome = "Enter a number, 0 or more.";
    tax = {
      mode: v.taxMode,
      filingStatus: v.filingStatus,
      otherIncomeUsd: otherIncomeUsd ?? 0,
      // Fields of the other mode are hidden: never an error, just 0 if unreadable (they aren't used).
      stateRate: v.taxMode === "brackets" ? pct("stateRate", v.stateRate, 0, 20) : (parsePercent(v.stateRate, 0, 20) ?? 0),
      niit: v.niit,
      flatShortRate: v.taxMode === "flat" ? pct("flatShort", v.flatShort, 0, 100) : (parsePercent(v.flatShort, 0, 100) ?? 0),
      flatLongRate: v.taxMode === "flat" ? pct("flatLong", v.flatLong, 0, 100) : (parsePercent(v.flatLong, 0, 100) ?? 0),
    };
  }

  const years = Number(v.horizon.trim());
  if (v.horizon.trim() === "" || !Number.isInteger(years) || years < 0 || years > MAX_HORIZON_YEARS) {
    errors.horizon = `Whole years, 0 to ${MAX_HORIZON_YEARS}.`;
  }
  const num = (key: keyof SettingsErrors, text: string, [min, max]: readonly [number, number], what: string) => {
    const n = parseNumber(text, min, max);
    if (n === null) errors[key] = `Enter ${what} from ${min} to ${max}.`;
    return n ?? min;
  };
  // Cycle fields only matter (and only show errors) in the cycle scenario.
  const isCycle = v.scenario === "cycle";
  const cycleNum = (key: keyof SettingsErrors, text: string, lim: readonly [number, number], what: string, fallback: number) =>
    isCycle ? num(key, text, lim, what) : (parseNumber(text, lim[0], lim[1]) ?? fallback);
  let peakDay: number | null = null;
  if (v.nextPeak.trim() !== "") {
    const y = Number(v.nextPeak.trim());
    if (Number.isInteger(y) && y >= 2000 && y <= 2100) peakDay = peakDayInYear(y);
    else if (isCycle) errors.nextPeak = "A year, e.g. 2029 (empty = the halving schedule).";
  }
  const overrides: Record<number, number> = {};
  for (const [year, text] of Object.entries(v.overrides)) {
    const n = parseAmount(text);
    if (n === null || n <= 0) errors[`override-${Number(year)}`] = "Enter a price above $0.";
    else overrides[Number(year)] = n;
  }
  const projection = {
    years: errors.horizon ? 0 : years,
    scenario: v.scenario,
    cagr: pct("cagr", v.cagr[v.scenario], ...LIMITS.cagr),
    raise: pct("raise", v.raise, ...LIMITS.raise),
    inflation: pct("inflation", v.inflation, ...LIMITS.inflation),
    cycle: {
      peakMultiple: cycleNum("cyclePeak", v.cyclePeak, LIMITS.cyclePeak, "a multiple", DEFAULT_CYCLE.peakMultiple),
      drawdown: cycleNum("cycleDrawdown", v.cycleDrawdown, LIMITS.cycleDrawdown, "a %", DEFAULT_CYCLE.drawdown * 100) / 100,
      lengthYears: cycleNum("cycleLength", v.cycleLength, LIMITS.cycleLength, "years", DEFAULT_CYCLE.lengthYears),
      peakDay,
    },
    shock: v.shock,
    overrides,
    expenseFactor: 1 + pct("expenseChange", v.expenseChange, ...LIMITS.expenseChange),
  };

  if (Object.keys(errors).length > 0) return { settings: null, errors };
  return { settings: { lotMethod: v.lotMethod, tax, projection }, errors };
}
