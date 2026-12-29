/**
 * The analysis page's options (/standard/analysis): defaults, validation of
 * what's typed, and the share link. Pure, tested in sensitivity.test.ts.
 *
 * The URL hash carries two parts:
 *   lab=1.xxx   the calculator's own share format (lab.ts encodeShare): the
 *               estimates form (switch date, capital, buffer, BTC, frequency,
 *               your income) and the settings (taxes, lot method, price path).
 *               "Open in the calculator" sends it back to the History or
 *               Projections view with the chosen cell.
 *   a=1.yyy     the analysis options below (only the ones changed).
 * Like the calculator's links, the hash never reaches the server.
 */
import { type Day, dayFromYmd, isoFromDay, ymd } from "./days";
import { DEFAULT_FORM, type FormValues, parseAmount, parseSavingRate } from "./form";
import { encodeShare, fromBase64Url, SHARE_PARAM, shareFromHash, type SharePayload, toBase64Url } from "./lab";
import { type Metric, METRICS, type Target, yearsToCover } from "./sensitivity";
import { DEFAULT_SETTINGS_VALUES, MAX_HORIZON_YEARS, type SettingsValues } from "./settings";

export interface AnalysisOptions {
  metric: Metric;
  /** Show the Bitcoin Standard minus staying in dollars. */
  vsDollars: boolean;
  target: Target;
  /** Heatmap ranges, as typed: yearly take-home ($) and saving rate (%). */
  incomeMin: string;
  incomeMax: string;
  rateMin: string;
  rateMax: string;
  rateStep: string;
  /** Use the "Best" lot method in the analysis too (2x the simulations); otherwise FIFO when the settings say Best. */
  useBest: boolean;
  /** Goal solver: "I want ₿X / $Y by the end of <year>". */
  goalKind: "btc" | "usd";
  goalAmount: string;
  goalYear: number;
  /** ...spending a saving rate (%) or fixed monthly expenses ($). */
  goalFlow: "rate" | "fixed";
  goalRate: string;
  goalExpenses: string;
  /** Entry points: the selected one (its id), or "" = the form's switch date. */
  entry: string;
}

export const DEFAULT_ANALYSIS: AnalysisOptions = {
  metric: "usd",
  vsDollars: false,
  target: "today",
  incomeMin: "20000",
  incomeMax: "300000",
  rateMin: "-10",
  rateMax: "60",
  rateStep: "5",
  useBest: false,
  goalKind: "btc",
  goalAmount: "1",
  goalYear: 2030,
  goalFlow: "rate",
  goalRate: "10",
  goalExpenses: "3500",
  entry: "",
};

export const RATE_STEPS = ["1", "2", "2.5", "5", "10"];
export const INCOME_LIMITS = [1_000, 10_000_000] as const;

/** Target years offered: this year's end up to the longest projection. */
export function targetYears(today: Day): number[] {
  const y = ymd(today).year;
  return Array.from({ length: MAX_HORIZON_YEARS + 1 }, (_, i) => y + i).filter((year) => yearsToCover(dayFromYmd(year, 11, 31), today) <= MAX_HORIZON_YEARS);
}

export interface ParsedAnalysis {
  incomeMin: number;
  incomeMax: number;
  rateMin: number;
  rateMax: number;
  rateStep: number;
  goal: { kind: "btc" | "usd"; amount: number } | null;
  goalRate: number | null;
  goalExpenses: number | null;
}

export type AnalysisErrors = Partial<Record<"income" | "rate" | "goalAmount" | "goalRate" | "goalExpenses", string>>;

/** Typed options -> numbers (rates as %), with an error per field that doesn't parse. */
export function parseAnalysis(o: AnalysisOptions): { parsed: ParsedAnalysis; errors: AnalysisErrors } {
  const errors: AnalysisErrors = {};
  const incomeMin = parseAmount(o.incomeMin);
  const incomeMax = parseAmount(o.incomeMax);
  const okIncome = (x: number | null) => x !== null && x >= INCOME_LIMITS[0] && x <= INCOME_LIMITS[1];
  if (!okIncome(incomeMin) || !okIncome(incomeMax) || incomeMax! <= incomeMin!) errors.income = "Two incomes from $1,000 to $10M, the first one lower.";
  const rateMin = parseSavingRate(o.rateMin);
  const rateMax = parseSavingRate(o.rateMax);
  const rateStep = RATE_STEPS.includes(o.rateStep) ? Number(o.rateStep) : 5;
  if (rateMin === null || rateMax === null || rateMax <= rateMin) errors.rate = "Two rates from -200% to 100%, the first one lower.";
  else if ((rateMax - rateMin) * 100 / rateStep > 60) errors.rate = "At most 60 rows: use a bigger step or a narrower range.";
  const amount = parseAmount(o.goalAmount);
  if (amount === null || amount <= 0) errors.goalAmount = "Enter an amount above 0.";
  const goalRate = parseSavingRate(o.goalRate);
  if (o.goalFlow === "rate" && goalRate === null) errors.goalRate = "A % from -200 to 100.";
  const goalExpenses = parseAmount(o.goalExpenses);
  if (o.goalFlow === "fixed" && goalExpenses === null) errors.goalExpenses = "Enter a number, 0 or more.";
  return {
    parsed: {
      incomeMin: incomeMin ?? 20_000,
      incomeMax: incomeMax ?? 300_000,
      rateMin: (rateMin ?? -0.1) * 100,
      rateMax: (rateMax ?? 0.6) * 100,
      rateStep,
      goal: amount !== null && amount > 0 ? { kind: o.goalKind, amount } : null,
      goalRate,
      goalExpenses,
    },
    errors,
  };
}

// ---- Validation of options read back from a link -------------------------------------------------

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const shortText = (x: unknown, max = 24): x is string => typeof x === "string" && x.length <= max;
const TEXT_KEYS = ["incomeMin", "incomeMax", "rateMin", "rateMax", "goalAmount", "goalRate", "goalExpenses"] as const;
const year = (x: unknown) => typeof x === "number" && Number.isInteger(x) && x >= 2000 && x <= 2100;

export function sanitizeAnalysis(x: unknown): AnalysisOptions {
  const o: AnalysisOptions = { ...DEFAULT_ANALYSIS };
  if (!isObj(x)) return o;
  for (const k of TEXT_KEYS) if (shortText(x[k])) o[k] = x[k];
  if (METRICS.some((m) => m.value === x.metric)) o.metric = x.metric as Metric;
  if (typeof x.vsDollars === "boolean") o.vsDollars = x.vsDollars;
  if (typeof x.useBest === "boolean") o.useBest = x.useBest;
  if (x.target === "today" || year(x.target)) o.target = x.target as Target;
  if (shortText(x.rateStep) && RATE_STEPS.includes(x.rateStep)) o.rateStep = x.rateStep;
  if (x.goalKind === "btc" || x.goalKind === "usd") o.goalKind = x.goalKind;
  if (year(x.goalYear)) o.goalYear = x.goalYear as number;
  if (x.goalFlow === "rate" || x.goalFlow === "fixed") o.goalFlow = x.goalFlow;
  if (shortText(x.entry, 16) && /^[a-z0-9]*$/.test(x.entry)) o.entry = x.entry;
  return o;
}

export const ANALYSIS_PARAM = "a";

export function encodeAnalysis(o: AnalysisOptions): string {
  const diff: Record<string, unknown> = {};
  for (const k of Object.keys(o) as (keyof AnalysisOptions)[]) if (o[k] !== DEFAULT_ANALYSIS[k]) diff[k] = o[k];
  return `1.${toBase64Url(JSON.stringify(diff))}`;
}

export function decodeAnalysis(text: string): AnalysisOptions | null {
  const m = /^1\.([A-Za-z0-9_-]{0,4000})$/.exec(text.trim());
  if (!m) return null;
  try {
    return sanitizeAnalysis(m[1] ? JSON.parse(fromBase64Url(m[1])) : {});
  } catch {
    return null;
  }
}

/** The page's state as a hash: "#lab=...&a=...". */
export function analysisHash(form: FormValues, settings: SettingsValues, options: AnalysisOptions): string {
  const params = new URLSearchParams();
  params.set(SHARE_PARAM, encodeShare({ mode: "estimates", settings, buffer: form.buffer, form }));
  params.set(ANALYSIS_PARAM, encodeAnalysis(options));
  return `#${params.toString()}`;
}

/** Back from a hash: the setup (estimates mode only; a bank-mode link brings just its assumptions) and the options. */
export function analysisFromHash(hash: string): { lab: SharePayload | null; options: AnalysisOptions | null } {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const a = params.get(ANALYSIS_PARAM);
  return { lab: shareFromHash(hash), options: a ? decodeAnalysis(a) : null };
}

/**
 * The calculator link for one point of the analysis: the form with that
 * income and saving rate (flat income, no preset), the switch date (moved
 * into the calculator's range), and a projection long enough for the target.
 * Opens the Projections view for a future target, History for today.
 */
export function calculatorHref(
  form: FormValues,
  settings: SettingsValues,
  point: { incomeUsd: number; ratePct: number | null; monthlyExpensesUsd?: number; switchDay: Day },
  bounds: { maxSwitchDay: Day; today: Day; targetDay: Day },
): string {
  const switchDay = Math.min(point.switchDay, bounds.maxSwitchDay);
  const years = Math.min(MAX_HORIZON_YEARS, Math.max(Number(settings.horizon) || 0, yearsToCover(bounds.targetDay, bounds.today)));
  const f: FormValues = {
    ...form,
    income: String(Math.round(point.incomeUsd)),
    perYear: false,
    incomeByYear: {},
    preset: "",
    switchDate: isoFromDay(switchDay),
    ...(point.ratePct !== null
      ? { expenseMode: "rate" as const, savingRate: String(Math.round(point.ratePct * 10) / 10) }
      : { expenseMode: "fixed" as const, expenses: String(Math.round(point.monthlyExpensesUsd ?? 0)) }),
  };
  const s: SettingsValues = { ...settings, horizon: String(years) };
  // A projected target opens the Projections view; today's opens History (real prices only).
  const path = bounds.targetDay > bounds.today ? "/standard/projections" : "/standard";
  return `${path}#${SHARE_PARAM}=${encodeShare({ mode: "estimates", settings: s, buffer: f.buffer, form: f })}`;
}

export { DEFAULT_FORM, DEFAULT_SETTINGS_VALUES };
