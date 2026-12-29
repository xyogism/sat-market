/**
 * The calculator form: default values, and turning what people type into
 * validated numbers for runCalculator(). Pure functions, no React.
 *
 * Inputs are kept as the raw text typed (so "1,0" or "" aren't "corrected"
 * mid-typing) and parsed on every change.
 */
import type { CalculatorInputs } from "./calculator";
import { type Day, dayFromIso, ymd } from "./days";
import type { PayFrequency } from "./types";

export interface FormValues {
  /** Yearly take-home income, USD. */
  income: string;
  /** Show and use the per-year income list. */
  perYear: boolean;
  /** Per-year income edits. Years that aren't here use `income`. */
  incomeByYear: Record<number, string>;
  /** Monthly expenses, USD (the "Fixed monthly expenses" mode). */
  expenses: string;
  /** "fixed": the monthly expenses above; "rate": expenses = take-home x (1 - saving rate), per year. */
  expenseMode: ExpenseMode;
  /** Saving rate, % of take-home income ("10" = 10%; negative = spending more than you earn). */
  savingRate: string;
  /** The "Start from a typical American" preset last applied (income/presets.ts), "" = none. */
  preset: string;
  frequency: PayFrequency;
  /** Starting capital (cash), USD. */
  capital: string;
  /** Cash buffer, USD: the part of the capital kept in dollars (the rest becomes BTC at the switch). */
  buffer: string;
  /** Starting BTC holdings. */
  btc: string;
  /** Cost basis of the starting BTC, USD per BTC. "" = BTC's close on the switch date. */
  costBasis: string;
  /** Switch date, "YYYY-MM-DD". */
  switchDate: string;
}

export const DEFAULT_FORM: FormValues = {
  income: "75000",
  perYear: false,
  incomeByYear: {},
  expenses: "3500",
  expenseMode: "fixed",
  savingRate: "10",
  preset: "",
  frequency: "biweekly",
  capital: "10000",
  buffer: "0",
  btc: "0",
  costBasis: "",
  switchDate: "2021-01-01",
};

export type ExpenseMode = "fixed" | "rate";

export const EXPENSE_MODES: { value: ExpenseMode; label: string }[] = [
  { value: "fixed", label: "Fixed monthly expenses" },
  { value: "rate", label: "Saving rate" },
];

/** Saving rate limits, %: up to 100 (spend nothing); negative = spend more than you earn (CE's lowest 20%: about -110%). */
export const SAVING_RATE_LIMITS = [-200, 100] as const;

/** "10" / "10%" / "-5.5" -> 0.1 / 0.1 / -0.055, or null outside SAVING_RATE_LIMITS. */
export function parseSavingRate(input: string): number | null {
  const cleaned = input.replace(/[%\s]/g, "").replace("−", "-");
  if (cleaned === "") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= SAVING_RATE_LIMITS[0] && n <= SAVING_RATE_LIMITS[1] ? n / 100 : null;
}

export const FREQUENCIES: { value: PayFrequency; label: string }[] = [
  { value: "biweekly", label: "Bi-weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "quarterly", label: "Quarterly" },
];

/** "$75,000" / " 75000 " / "0" -> number. null for empty, negative or non-numbers. */
export function parseAmount(input: string): number | null {
  const cleaned = input.replace(/[$,₿\s]/g, "");
  if (cleaned === "") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Calendar years from the switch date's year to `lastDay`'s year (for the per-year income list). */
export function incomeYears(switchDay: Day, lastDay: Day): number[] {
  const years: number[] = [];
  for (let y = ymd(switchDay).year; y <= ymd(lastDay).year; y++) years.push(y);
  return years;
}

/** Field name -> error message. Per-year rows use the key "year-2023". */
export type FormErrors = Partial<Record<keyof FormValues | `year-${number}`, string>>;

/**
 * Validate the form. Returns the engine inputs, or null plus error messages.
 * `minDay` / `maxDay` bound the switch date (BTC history we have).
 */
export function parseForm(
  v: FormValues,
  minDay: Day,
  maxDay: Day,
  lastDay: Day,
): { inputs: CalculatorInputs | null; errors: FormErrors } {
  const errors: FormErrors = {};
  const amount = (key: "income" | "expenses" | "capital" | "buffer" | "btc") => {
    const n = parseAmount(v[key]);
    if (n === null) errors[key] = "Enter a number, 0 or more.";
    return n ?? 0;
  };

  const yearlyIncomeUsd = amount("income");
  // The hidden mode's field is never an error (just 0 / null if unreadable).
  const rateMode = v.expenseMode === "rate";
  const monthlyExpensesUsd = rateMode ? (parseAmount(v.expenses) ?? 0) : amount("expenses");
  let savingRate: number | null = null;
  if (rateMode) {
    savingRate = parseSavingRate(v.savingRate);
    if (savingRate === null) errors.savingRate = `Enter a % from ${SAVING_RATE_LIMITS[0]} to ${SAVING_RATE_LIMITS[1]}.`;
  }
  const startCashUsd = amount("capital");
  const cashBufferUsd = amount("buffer");
  const startBtc = amount("btc");

  let startBtcCostPerBtc: number | null = null;
  if (v.costBasis.trim() !== "") {
    startBtcCostPerBtc = parseAmount(v.costBasis);
    if (startBtcCostPerBtc === null) errors.costBasis = "Enter a price per BTC, or leave empty.";
  }

  const switchDay = dayFromIso(v.switchDate);
  if (switchDay === null) errors.switchDate = "Pick a date.";
  else if (switchDay < minDay || switchDay > maxDay) errors.switchDate = "Pick a date within the allowed range.";

  let incomeByYear: Record<number, number> | undefined;
  if (v.perYear && switchDay !== null) {
    incomeByYear = {};
    for (const year of incomeYears(switchDay, lastDay)) {
      const text = v.incomeByYear[year];
      if (text === undefined) continue; // untouched row: uses the base income
      const n = parseAmount(text);
      if (n === null) errors[`year-${year}`] = "0 or more";
      else incomeByYear[year] = n;
    }
  }

  if (Object.keys(errors).length > 0 || switchDay === null) return { inputs: null, errors };
  return {
    inputs: {
      switchDay,
      frequency: v.frequency,
      yearlyIncomeUsd,
      incomeByYear,
      monthlyExpensesUsd,
      savingRate,
      startCashUsd,
      cashBufferUsd,
      startBtc,
      startBtcCostPerBtc,
    },
    errors,
  };
}
