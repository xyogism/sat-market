/**
 * "Start from a typical American": income presets built from official BLS
 * data (snapshot.ts, refreshed by the worker into the database), turned into
 * the calculator's per-year TAKE-HOME income and a saving rate.
 *
 * Two kinds of group:
 *
 *   CE (Consumer Expenditure Surveys): households ("consumer units"), MEAN
 *   income and spending of the group. Take-home pay per year =
 *       income after taxes - personal insurance & pensions
 *   (Social Security deductions and retirement contributions come out of a
 *   paycheck before it lands; CE counts them as spending). Spending is
 *   total expenditures minus the same amount, so the saving is exactly CE's
 *   after-tax income minus total expenditures. Saving rate = saving /
 *   take-home. CE publishes no medians: the "median household" preset is
 *   the middle income quintile (41st-60th percentile), which contains the
 *   median household, and is labelled as the mean of that group.
 *   2024: BLS published no after-tax income (its tax model wasn't updated),
 *   so 2024 after-tax income = 2024 before-tax income x the group's newest
 *   after-tax / before-tax ratio (2023), flagged "estimated".
 *
 *   CPS (Current Population Survey): the MEDIAN full-time wage and salary
 *   worker (one person, before taxes). Take-home = weekly median x 52 minus
 *   federal income tax (single filer, standard deduction, and the personal
 *   exemption before 2018, with the IRS brackets in taxData.ts) and 7.65%
 *   payroll tax (Social Security + Medicare). State and local income tax is
 *   NOT deducted (0% to ~5% depending on the state); the UI says so. CPS has
 *   no spending data, so these presets default to a 10% saving rate.
 *
 * Years past the newest data (e.g. 2025-2026 for CE) continue from the
 * newest year at the projection's raise %, flagged "extended". Everything a
 * preset fills in stays editable. Pure functions, tested in presets.test.ts.
 */
import { type Day, dayFromIso, ymd } from "../days";
import { type FormValues, incomeYears } from "../form";
import { bracketsFor, ordinaryTax } from "../tax";
import { INCOME_SNAPSHOT, type SeriesMap, seriesUrls, yearTableUrl } from "./snapshot";

export type { SeriesMap } from "./snapshot";

export type PresetGroup = "typical" | "quintile" | "occupation" | "worker";

export interface IncomePreset {
  id: string;
  /** Option text in the picker: short enough for the narrow form column (≤ 27 characters, about 180 px at 14 px). */
  label: string;
  /** Short name for chips and saved scenarios. */
  short: string;
  group: PresetGroup;
  source: "ce" | "cps";
  /** CE demographic code (e.g. "0104") or the CPS series id. */
  code: string;
  /** One line: what the numbers are. */
  what: string;
}

export const PRESET_GROUPS: { group: PresetGroup; label: string }[] = [
  { group: "typical", label: "Typical American" },
  { group: "quintile", label: "Households by income (20% each)" },
  { group: "occupation", label: "Households by occupation (CE)" },
  { group: "worker", label: "Full-time workers by occupation (CPS)" },
];

const CE_HOUSEHOLD = "Mean take-home pay and spending of these households (BLS Consumer Expenditure Surveys).";
const CE_OCCUPATION = "Households grouped by the occupation of the main earner: mean take-home pay and spending (BLS CE).";
const CPS_WORKER = "Median full-time worker's pay (BLS Current Population Survey), minus federal income and payroll tax.";

export const INCOME_PRESETS: IncomePreset[] = [
  { id: "ce-all", label: "Average household (mean)", short: "Average household", group: "typical", source: "ce", code: "0101", what: `All U.S. households. The average sits above the median: top incomes pull it up. ${CE_HOUSEHOLD}` },
  { id: "cps-all", label: "Median full-time worker", short: "Median worker", group: "typical", source: "cps", code: "LEU0252881500", what: CPS_WORKER },
  { id: "ce-q1", label: "Lowest 20% of households", short: "Lowest 20%", group: "quintile", source: "ce", code: "0102", what: `Spends more than its reported income every year (savings, help from family, under-reported income). ${CE_HOUSEHOLD}` },
  { id: "ce-q2", label: "Second 20%", short: "Second 20%", group: "quintile", source: "ce", code: "0103", what: CE_HOUSEHOLD },
  { id: "ce-q3", label: "Middle 20% (median)", short: "Median household", group: "quintile", source: "ce", code: "0104", what: `The middle 20% of households by income (41st to 60th percentile), which includes the median household. CE publishes means, not medians, so this is the mean of that middle group. ${CE_HOUSEHOLD}` },
  { id: "ce-q4", label: "Fourth 20%", short: "Fourth 20%", group: "quintile", source: "ce", code: "0105", what: CE_HOUSEHOLD },
  { id: "ce-q5", label: "Highest 20%", short: "Highest 20%", group: "quintile", source: "ce", code: "0106", what: CE_HOUSEHOLD },
  { id: "ce-occ-mgr", label: "Managers & professionals", short: "Managers & professionals", group: "occupation", source: "ce", code: "1204", what: CE_OCCUPATION },
  { id: "ce-occ-tech", label: "Technical, sales & clerical", short: "Technical, sales & clerical", group: "occupation", source: "ce", code: "1205", what: CE_OCCUPATION },
  { id: "ce-occ-service", label: "Service workers", short: "Service workers", group: "occupation", source: "ce", code: "1206", what: CE_OCCUPATION },
  { id: "ce-occ-construction", label: "Construction & mechanics", short: "Construction & mechanics", group: "occupation", source: "ce", code: "1207", what: CE_OCCUPATION },
  { id: "ce-occ-operators", label: "Operators & laborers", short: "Operators & laborers", group: "occupation", source: "ce", code: "1208", what: CE_OCCUPATION },
  { id: "ce-occ-wage", label: "All wage & salary earners", short: "Wage & salary earners", group: "occupation", source: "ce", code: "1203", what: CE_OCCUPATION },
  { id: "ce-occ-self", label: "Self-employed", short: "Self-employed", group: "occupation", source: "ce", code: "1202", what: `${CE_OCCUPATION} Small sample: jumps a lot from year to year.` },
  { id: "cps-mgmt", label: "Management & professional", short: "Mgmt & professional (worker)", group: "worker", source: "cps", code: "LEU0254524600", what: CPS_WORKER },
  { id: "cps-service", label: "Service", short: "Service (worker)", group: "worker", source: "cps", code: "LEU0254543400", what: CPS_WORKER },
  { id: "cps-sales", label: "Sales & office", short: "Sales & office (worker)", group: "worker", source: "cps", code: "LEU0254550200", what: CPS_WORKER },
  { id: "cps-construction", label: "Construction & maintenance", short: "Construction & maintenance (worker)", group: "worker", source: "cps", code: "LEU0254557400", what: CPS_WORKER },
  { id: "cps-production", label: "Production & transport", short: "Production & transport (worker)", group: "worker", source: "cps", code: "LEU0254566200", what: CPS_WORKER },
];

export const PRESET_IDS = INCOME_PRESETS.map((p) => p.id);
export const DEFAULT_PRESET_ID = "ce-q3";
/** CPS has no spending data: the saving rate these presets start with, %. */
export const FALLBACK_SAVING_RATE_PCT = 10;

export function presetById(id: string): IncomePreset | null {
  return INCOME_PRESETS.find((p) => p.id === id) ?? null;
}

/** The BLS series a preset reads. */
export function presetSeries(p: IncomePreset): string[] {
  if (p.source === "cps") return [p.code];
  return ["INCAFTTX", "INCBEFTX", "TOTALEXP", "INSPENSN"].map((item) => `CXU${item}LB${p.code}M`);
}

/** Every series any preset reads (what the worker fetches). */
export const ALL_PRESET_SERIES = [...new Set(INCOME_PRESETS.flatMap(presetSeries))];

/** Database rows over the snapshot: a stored value wins, new years are added. */
export function mergeSeries(base: SeriesMap, rows: { seriesId: string; year: number; value: number }[]): SeriesMap {
  const out: SeriesMap = {};
  for (const [id, years] of Object.entries(base)) out[id] = { ...years };
  for (const r of rows) {
    if (!Number.isInteger(r.year) || !Number.isFinite(r.value)) continue;
    (out[r.seriesId] ??= {})[r.year] = r.value;
  }
  return out;
}

// ---- Federal tax for the CPS (pre-tax) presets ------------------------------------

/** Single filer's standard deduction, by tax year (IRS Revenue Procedures; 2025 as raised by Pub. L. 119-21). */
export const STANDARD_DEDUCTION_SINGLE: Record<number, number> = {
  2015: 6_300, 2016: 6_300, 2017: 6_350, 2018: 12_000, 2019: 12_200, 2020: 12_400,
  2021: 12_550, 2022: 12_950, 2023: 13_850, 2024: 14_600, 2025: 15_750, 2026: 16_100,
};
/** Personal exemption (suspended from 2018 by the Tax Cuts and Jobs Act). */
export const PERSONAL_EXEMPTION: Record<number, number> = { 2015: 4_000, 2016: 4_050, 2017: 4_050 };
/** Employee share of Social Security (6.2%) + Medicare (1.45%); medians are far below the wage base. */
export const PAYROLL_TAX_RATE = 0.0765;

/** Federal income tax + payroll tax on a year's wages, single filer, no other income. */
export function wageTaxes(year: number, grossUsd: number): { federalUsd: number; payrollUsd: number } {
  const years = Object.keys(STANDARD_DEDUCTION_SINGLE).map(Number);
  const y = Math.min(Math.max(year, Math.min(...years)), Math.max(...years));
  const deduction = STANDARD_DEDUCTION_SINGLE[y] + (PERSONAL_EXEMPTION[y] ?? 0);
  const federalUsd = ordinaryTax(Math.max(0, grossUsd - deduction), bracketsFor(y, "single", 0));
  return { federalUsd, payrollUsd: grossUsd * PAYROLL_TAX_RATE };
}

// ---- Yearly figures -----------------------------------------------------------------

export interface IncomeRow {
  year: number;
  /** Take-home pay for the year, USD. */
  takeHomeUsd: number;
  /** Before-tax income (CE) or gross wages (CPS), USD. */
  grossUsd: number;
  /** Spending out of take-home pay (CE only), USD. */
  spendingUsd: number | null;
  /** (take-home - spending) / take-home, as a fraction (CE only); can be negative. */
  savingRate: number | null;
  /** After-tax income estimated (no BLS figure that year). */
  estimated: boolean;
}

/** A preset's figures for every year the data covers, oldest first. */
export function presetRows(p: IncomePreset, series: SeriesMap): IncomeRow[] {
  if (p.source === "cps") {
    const weekly = series[p.code] ?? {};
    return Object.keys(weekly)
      .map(Number)
      .sort((a, b) => a - b)
      .map((year) => {
        const grossUsd = weekly[year] * 52;
        const t = wageTaxes(year, grossUsd);
        return { year, grossUsd, takeHomeUsd: grossUsd - t.federalUsd - t.payrollUsd, spendingUsd: null, savingRate: null, estimated: false };
      });
  }
  const [after, before, spent, pensions] = presetSeries(p).map((id) => series[id] ?? {});
  const years = Object.keys(before)
    .map(Number)
    .filter((y) => spent[y] !== undefined && pensions[y] !== undefined)
    .sort((a, b) => a - b);
  const rows: IncomeRow[] = [];
  for (const year of years) {
    let afterTax = after[year];
    let estimated = false;
    if (afterTax === undefined) {
      // Newest year with both: its after-tax / before-tax ratio.
      const ref = Object.keys(after)
        .map(Number)
        .filter((y) => y < year && before[y])
        .sort((a, b) => b - a)[0];
      if (ref === undefined) continue;
      afterTax = before[year] * (after[ref] / before[ref]);
      estimated = true;
    }
    const takeHomeUsd = afterTax - pensions[year];
    const spendingUsd = spent[year] - pensions[year];
    if (takeHomeUsd <= 0) continue;
    rows.push({ year, takeHomeUsd, grossUsd: before[year], spendingUsd, savingRate: (takeHomeUsd - spendingUsd) / takeHomeUsd, estimated });
  }
  return rows;
}

// ---- Applying a preset to the form ---------------------------------------------------

export type RowKind = "data" | "estimated" | "extended" | "before";

export interface PresetPlan {
  preset: IncomePreset;
  /** Year -> take-home income (rounded USD) and where it came from. */
  years: { year: number; usd: number; kind: RowKind }[];
  firstDataYear: number;
  lastDataYear: number;
  /** Default saving rate, % (one decimal): the group's average over the data years used, or 10% for CPS. */
  savingRatePct: number;
  /** Data years the saving rate averages ([from, to]); null = the 10% fallback. */
  savingRateYears: [number, number] | null;
  /** Monthly spending in the newest data year (for "Fixed monthly expenses"), USD. */
  monthlyExpensesUsd: number;
  /** One URL per data year (BLS's table for that year) plus the series pages. */
  sources: { label: string; url: string }[];
}

/**
 * What applying `presetId` fills in for a switch on `switchDay` with history up
 * to `lastDay`: every calendar year in between, from the data where it
 * exists, then extended at `raise` (fraction) per year. null = unknown preset
 * or no data.
 */
export function planPreset(presetId: string, series: SeriesMap, switchDay: Day, lastDay: Day, raise: number): PresetPlan | null {
  const preset = presetById(presetId);
  if (!preset) return null;
  const rows = presetRows(preset, series);
  if (rows.length === 0) return null;
  const byYear = new Map(rows.map((r) => [r.year, r]));
  const first = rows[0];
  const last = rows[rows.length - 1];

  const years = incomeYears(switchDay, lastDay).map((year) => {
    const row = byYear.get(year);
    if (row) return { year, usd: Math.round(row.takeHomeUsd), kind: (row.estimated ? "estimated" : "data") as RowKind };
    if (year > last.year) return { year, usd: Math.round(last.takeHomeUsd * (1 + raise) ** (year - last.year)), kind: "extended" as RowKind };
    return { year, usd: Math.round((byYear.get(year) ?? first).takeHomeUsd), kind: "before" as RowKind };
  });

  // Saving rate: the average over the data years in the run (all data years if the run starts after them).
  const switchYear = ymd(switchDay).year;
  let used = rows.filter((r) => r.savingRate !== null && r.year >= switchYear);
  if (used.length === 0) used = rows.filter((r) => r.savingRate !== null).slice(-1);
  const savingRatePct =
    used.length > 0 ? Math.round((used.reduce((s, r) => s + r.savingRate!, 0) / used.length) * 1000) / 10 : FALLBACK_SAVING_RATE_PCT;
  const monthlyExpensesUsd = Math.round((last.spendingUsd ?? last.takeHomeUsd * (1 - FALLBACK_SAVING_RATE_PCT / 100)) / 12);

  const table = preset.source === "cps" ? "cps" : preset.group === "occupation" ? "ce-occupation" : "ce-quintile";
  const sourceYears = rows.filter((r) => r.year >= Math.min(switchYear, last.year)).map((r) => r.year);
  const sources = [
    ...sourceYears.map((y) => ({ label: `${y} table`, url: yearTableUrl(table, y) })),
    ...presetSeries(preset).map((id) => ({ label: id, url: seriesUrls(id).bls })),
  ];

  return {
    preset,
    years,
    firstDataYear: first.year,
    lastDataYear: last.year,
    savingRatePct,
    savingRateYears: used.length > 0 ? [used[0].year, used[used.length - 1].year] : null,
    monthlyExpensesUsd,
    sources,
  };
}

/**
 * The form with a preset applied: per-year income on (every year filled),
 * the base income = the newest year's (the projection grows from it), the
 * "Saving rate" mode at the group's default rate, and the fixed monthly
 * expenses set to the group's newest spending (for when you switch modes).
 * Unknown preset or a switch date that doesn't parse: the form unchanged.
 */
export function applyPreset(form: FormValues, presetId: string, series: SeriesMap, lastDay: Day, raise: number): FormValues {
  const switchDay = dayFromIso(form.switchDate);
  if (switchDay === null || switchDay > lastDay) return form;
  const plan = planPreset(presetId, series, switchDay, lastDay, raise);
  if (!plan) return form;
  return {
    ...form,
    preset: presetId,
    perYear: true,
    incomeByYear: Object.fromEntries(plan.years.map((y) => [y.year, String(y.usd)])),
    income: String(plan.years[plan.years.length - 1].usd),
    expenseMode: "rate",
    savingRate: String(plan.savingRatePct),
    expenses: String(plan.monthlyExpensesUsd),
  };
}

/** Years whose typed income differs from what the preset filled in (you edited them). */
export function editedYears(form: FormValues, plan: PresetPlan): number[] {
  return plan.years.filter((y) => form.incomeByYear[y.year] !== undefined && form.incomeByYear[y.year] !== String(y.usd)).map((y) => y.year);
}

export { INCOME_SNAPSHOT };
