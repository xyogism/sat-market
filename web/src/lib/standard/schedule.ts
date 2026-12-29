/**
 * The synthetic cash-flow schedule: turns "I take home $75,000 a year, paid
 * bi-weekly, and spend $3,500 a month" into a list of dated events for the
 * engine. 
 *
 * Choices, in plain words:
 *   - Paydays start ON the switch date (you switch on a payday).
 *       bi-weekly: every 14 days.
 *       monthly / quarterly: the switch date's day of the month, every 1 / 3
 *       months, clamped to the month's end (switch on the 31st -> Feb 28).
 *   - Paycheck = that CALENDAR YEAR's take-home income / paychecks per year
 *     (26, 12 or 4). A bi-weekly year occasionally has 27 paydays; like many
 *     real payrolls, that year simply pays one extra paycheck.
 *   - Expenses are paid monthly on the switch date's day of the month,
 *     starting ONE month after the switch: the month you switch in is
 *     assumed to be paid for already (or, equivalently, bills are paid at
 *     the end of each month you lived through).
 *   - Expenses are either a fixed monthly amount (grown by inflation in the
 *     projection), or, with a saving rate, that month's calendar year's
 *     take-home income / 12 x (1 - saving rate): they follow income (and the
 *     raise in the projection) instead of inflation.
 */
import { addMonthsClamped, type Day, ymd } from "./days";
import { type CashFlowEvent, type PayFrequency, PERIODS_PER_YEAR } from "./types";

export interface ScheduleInputs {
  switchDay: Day;
  endDay: Day;
  frequency: PayFrequency;
  /** Yearly take-home (after-tax) income in USD. */
  yearlyIncomeUsd: number;
  /** Optional per-calendar-year overrides of yearlyIncomeUsd, e.g. { 2023: 90000 }. */
  incomeByYear?: Record<number, number>;
  monthlyExpensesUsd: number;
  /** Saving rate (fraction): expenses = the year's income x (1 - rate) / 12 a month. null / absent = fixed. */
  savingRate?: number | null;
  /**
   * Growth for the projection: calendar years after `baseYear` (today's
   * year) get income x (1 + raise)^(years after) and expenses x
   * (1 + inflation)^(years after). Fractions, e.g. 0.03.
   */
  growth?: Growth;
}

export interface Growth {
  baseYear: number;
  raise: number;
  inflation: number;
}

/** Growth factor for `year`: 1 up to the base year, then compounding yearly. */
export function growthFactor(year: number, rate: number, baseYear: number): number {
  return year > baseYear ? (1 + rate) ** (year - baseYear) : 1;
}

/** Every payday from switchDay up to and including endDay. */
export function paydays(switchDay: Day, endDay: Day, frequency: PayFrequency): Day[] {
  const days: Day[] = [];
  if (frequency === "biweekly") {
    for (let d = switchDay; d <= endDay; d += 14) days.push(d);
  } else {
    const step = frequency === "monthly" ? 1 : 3;
    for (let i = 0; ; i += step) {
      const d = addMonthsClamped(switchDay, i);
      if (d > endDay) break;
      days.push(d);
    }
  }
  return days;
}

/** Monthly expense days: one month after the switch, then every month, up to endDay. */
export function expenseDays(switchDay: Day, endDay: Day): Day[] {
  const days: Day[] = [];
  for (let i = 1; ; i++) {
    const d = addMonthsClamped(switchDay, i);
    if (d > endDay) break;
    days.push(d);
  }
  return days;
}

/** Take-home income for a calendar year: the override if there is one, else the base. */
export function incomeForYear(year: number, base: number, byYear?: Record<number, number>): number {
  return byYear?.[year] ?? base;
}

/** The take-home income used for a calendar year: projected years grow from the base year's income. */
export function scheduledIncome(s: Pick<ScheduleInputs, "yearlyIncomeUsd" | "incomeByYear" | "growth">, year: number): number {
  const g = s.growth;
  return g && year > g.baseYear
    ? incomeForYear(g.baseYear, s.yearlyIncomeUsd, s.incomeByYear) * growthFactor(year, g.raise, g.baseYear)
    : incomeForYear(year, s.yearlyIncomeUsd, s.incomeByYear);
}

/** Monthly expenses with a saving rate: the year's income / 12 x (1 - rate), never below 0. */
export function savingRateExpense(yearlyIncomeUsd: number, savingRate: number): number {
  return Math.max(0, (yearlyIncomeUsd / 12) * (1 - savingRate));
}

/** Paychecks and expenses as one list of events, sorted by day. */
export function buildSchedule(s: ScheduleInputs): CashFlowEvent[] {
  const perYear = PERIODS_PER_YEAR[s.frequency];
  const events: CashFlowEvent[] = [];

  const g = s.growth;
  for (const day of paydays(s.switchDay, s.endDay, s.frequency)) {
    const yearly = scheduledIncome(s, ymd(day).year);
    if (yearly > 0) events.push({ day, kind: "income", usd: yearly / perYear });
  }
  const rate = s.savingRate ?? null;
  if (rate !== null) {
    for (const day of expenseDays(s.switchDay, s.endDay)) {
      const usd = savingRateExpense(scheduledIncome(s, ymd(day).year), rate);
      if (usd > 0) events.push({ day, kind: "expense", usd });
    }
  } else if (s.monthlyExpensesUsd > 0) {
    for (const day of expenseDays(s.switchDay, s.endDay)) {
      const f = g ? growthFactor(ymd(day).year, g.inflation, g.baseYear) : 1;
      events.push({ day, kind: "expense", usd: s.monthlyExpensesUsd * f });
    }
  }
  return events.sort((a, b) => a.day - b.day);
}

/**
 * Future monthly income and expenses for a projection (bank mode): one of
 * each per month, on `fromDay`'s day of the month, starting one month after
 * it, growing by calendar year like buildSchedule.
 */
export function monthlyProjection(p: {
  fromDay: Day;
  toDay: Day;
  monthlyIncomeUsd: number;
  monthlyExpensesUsd: number;
  growth: Growth;
}): CashFlowEvent[] {
  const events: CashFlowEvent[] = [];
  for (let i = 1; ; i++) {
    const day = addMonthsClamped(p.fromDay, i);
    if (day > p.toDay) break;
    const { year } = ymd(day);
    const income = p.monthlyIncomeUsd * growthFactor(year, p.growth.raise, p.growth.baseYear);
    const expense = p.monthlyExpensesUsd * growthFactor(year, p.growth.inflation, p.growth.baseYear);
    if (income > 0) events.push({ day, kind: "income", usd: income });
    if (expense > 0) events.push({ day, kind: "expense", usd: expense });
  }
  return events;
}
