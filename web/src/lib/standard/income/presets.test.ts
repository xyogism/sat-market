/**
 * BLS income presets: data coverage per group and year, take-home math,
 * applying a preset to the form, the saving-rate expenses (and the dollars
 * baseline using the same flows), and share links / saved scenarios
 * carrying the preset and the saving rate.
 * Run with:  npm test
 */
import { describe, expect, it } from "vitest";
import { runCalculator, runEstimateModel } from "../calculator";
import { dayFromIso } from "../days";
import { DEFAULT_FORM, type FormValues, parseForm } from "../form";
import {
  addScenario,
  decodeShare,
  encodeShare,
  formWithScenarioIncome,
  loadScenarios,
  sanitizeForm,
  scenarioIncomeOf,
  storeScenarios,
} from "../lab";
import { computeLabJob } from "../labRun";
import { DEFAULT_MODEL_SETTINGS, type ModelSettings } from "../model";
import { createPriceLookup } from "../prices";
import { buildSchedule, savingRateExpense } from "../schedule";
import { DEFAULT_SETTINGS_VALUES } from "../settings";
import type { DailyClose } from "../types";
import {
  ALL_PRESET_SERIES,
  applyPreset,
  editedYears,
  INCOME_PRESETS,
  INCOME_SNAPSHOT,
  mergeSeries,
  planPreset,
  presetById,
  presetRows,
  PRESET_IDS,
  wageTaxes,
} from "./presets";
import { seriesUrls, yearTableUrl } from "./snapshot";

const d = (iso: string) => dayFromIso(iso)!;
const TODAY = d("2026-10-08");
const preset = (id: string) => presetById(id)!;
const rows = (id: string) => presetRows(preset(id), INCOME_SNAPSHOT);
const row = (id: string, year: number) => rows(id).find((r) => r.year === year)!;

describe("data shape and coverage", () => {
  it("picker labels are short enough for the narrow form column, and unique", () => {
    for (const p of INCOME_PRESETS) expect(p.label.length, p.label).toBeLessThanOrEqual(27);
    expect(new Set(INCOME_PRESETS.map((p) => p.label)).size).toBe(INCOME_PRESETS.length);
    expect(INCOME_PRESETS.find((p) => p.id === "ce-q3")?.label).toBe("Middle 20% (median)");
  });

  it("the snapshot holds exactly the series the presets read, each with consecutive years from 2015", () => {
    expect(Object.keys(INCOME_SNAPSHOT).sort()).toEqual([...ALL_PRESET_SERIES].sort());
    expect(ALL_PRESET_SERIES).toHaveLength(58);
    for (const [id, years] of Object.entries(INCOME_SNAPSHOT)) {
      const ys = Object.keys(years).map(Number);
      expect(ys[0], id).toBe(2015);
      expect(ys, id).toEqual(ys.map((_, i) => 2015 + i));
      for (const v of Object.values(years)) expect(v, id).toBeGreaterThan(0);
    }
  });

  it("CE: after-tax income 2015-2023, before-tax / spending / pensions 2015-2024; CPS 2015-2025", () => {
    for (const [id, years] of Object.entries(INCOME_SNAPSHOT)) {
      const last = Math.max(...Object.keys(years).map(Number));
      expect(last, id).toBe(id.startsWith("CXUINCAFTTX") ? 2023 : id.startsWith("CXU") ? 2024 : 2025);
    }
  });

  it("every preset has one row per year, 2015 to its newest year (CE 2024, CPS 2025), with positive take-home", () => {
    expect(new Set(PRESET_IDS).size).toBe(INCOME_PRESETS.length);
    for (const p of INCOME_PRESETS) {
      const r = presetRows(p, INCOME_SNAPSHOT);
      expect(r.map((x) => x.year), p.id).toEqual(Array.from({ length: p.source === "ce" ? 10 : 11 }, (_, i) => 2015 + i));
      for (const x of r) {
        expect(x.takeHomeUsd, `${p.id} ${x.year}`).toBeGreaterThan(5_000);
        // Not always below before-tax income: the lowest 40% got more back than they paid in 2020-21
        // (stimulus payments, refundable child tax credit), which CE counts in after-tax income.
        expect(x.takeHomeUsd).toBeLessThan(x.grossUsd * (["ce-q1", "ce-q2"].includes(p.id) ? 1.25 : 1));
        expect(x.estimated).toBe(p.source === "ce" && x.year === 2024);
        if (p.source === "ce") expect(x.savingRate).not.toBeNull();
        else expect(x.savingRate).toBeNull();
      }
    }
  });

  it("every year has a source URL (the BLS table for that year) and every series a BLS page", () => {
    expect(yearTableUrl("ce-quintile", 2019)).toBe(
      "https://www.bls.gov/cex/tables/calendar-year/mean-item-share-average-standard-error/cu-income-quintiles-before-taxes-2019.pdf",
    );
    expect(yearTableUrl("cps", 2018)).toBe("https://www.bls.gov/cps/aa2018/cpsaat39.pdf");
    expect(seriesUrls("LEU0252881500").fred).toBe("https://fred.stlouisfed.org/series/LEU0252881500A");
    const plan = planPreset("ce-q3", INCOME_SNAPSHOT, d("2021-01-01"), TODAY, 0.03)!;
    expect(plan.sources.filter((s) => s.label.endsWith("table")).map((s) => s.label)).toEqual(["2021 table", "2022 table", "2023 table", "2024 table"]);
  });
});

describe("take-home pay", () => {
  it("CE: after-tax income minus personal insurance & pensions; spending minus the same; saving rate of take-home", () => {
    // Middle quintile (the median household), 2023: after-tax 66,606, spending 65,487, pensions 5,942.
    const r = row("ce-q3", 2023);
    expect(r.takeHomeUsd).toBe(66_606 - 5_942);
    expect(r.spendingUsd).toBe(65_487 - 5_942);
    expect(r.savingRate).toBeCloseTo((66_606 - 65_487) / (66_606 - 5_942), 10);
    expect(row("ce-all", 2023).takeHomeUsd).toBe(87_869 - 9_556);
  });

  it("CE 2024 (no after-tax figure): before-tax x the 2023 after-tax share, flagged estimated", () => {
    const r = row("ce-q3", 2024);
    expect(r.estimated).toBe(true);
    expect(r.takeHomeUsd).toBeCloseTo(74_474 * (66_606 / 71_057) - 6_248, 6);
    expect(Math.round(r.takeHomeUsd)).toBe(63_561);
  });

  it("the lowest 20% spends more than it reports earning (negative saving rate)", () => {
    for (const r of rows("ce-q1")) expect(r.savingRate!).toBeLessThan(-0.5);
  });

  it("CPS: weekly median x 52, minus federal income tax (single, standard deduction) and 7.65% payroll tax", () => {
    // 2024: $1,159/week -> $60,268; taxable 60,268 - 14,600 = 45,668 -> 10% x 11,600 + 12% x 34,068.
    const r = row("cps-all", 2024);
    expect(r.grossUsd).toBe(60_268);
    const t = wageTaxes(2024, 60_268);
    expect(t.federalUsd).toBeCloseTo(1_160 + 0.12 * 34_068, 6);
    expect(t.payrollUsd).toBeCloseTo(60_268 * 0.0765, 6);
    expect(r.takeHomeUsd).toBeCloseTo(60_268 - t.federalUsd - t.payrollUsd, 6);
    // 2017 (before the TCJA): standard deduction 6,350 + personal exemption 4,050.
    expect(wageTaxes(2017, 44_720).federalUsd).toBeCloseTo(932.5 + 0.15 * (44_720 - 10_400 - 9_325), 6);
  });
});

describe("applying a preset", () => {
  const form: FormValues = { ...DEFAULT_FORM, switchDate: "2021-01-01" };
  const applied = applyPreset(form, "ce-q3", INCOME_SNAPSHOT, TODAY, 0.03);

  it("fills every year from the switch to today: data, then the 2024 estimate, then extended at the raise", () => {
    const by = (y: number) => Number(applied.incomeByYear[y]);
    expect(Object.keys(applied.incomeByYear).map(Number)).toEqual([2021, 2022, 2023, 2024, 2025, 2026]);
    expect(by(2021)).toBe(Math.round(60_957 - 5_021));
    expect(by(2023)).toBe(60_664);
    expect(by(2024)).toBe(63_561);
    expect(by(2025)).toBe(Math.round(row("ce-q3", 2024).takeHomeUsd * 1.03));
    expect(by(2026)).toBe(Math.round(row("ce-q3", 2024).takeHomeUsd * 1.03 ** 2));
    expect(applied.income).toBe(applied.incomeByYear[2026]); // the projection grows from today's year
    expect(applied).toMatchObject({ perYear: true, preset: "ce-q3", expenseMode: "rate" });
  });

  it("defaults the saving rate to the group's average over the data years used, and fixed expenses to its newest spending", () => {
    const avg = [2021, 2022, 2023, 2024].reduce((s, y) => s + row("ce-q3", y).savingRate!, 0) / 4;
    expect(Number(applied.savingRate)).toBeCloseTo(avg * 100, 1);
    expect(applied.savingRate).toBe("4.5");
    expect(applied.expenses).toBe(String(Math.round((66_900 - 6_248) / 12)));
  });

  it("CPS presets start at a 10% saving rate", () => {
    expect(applyPreset(form, "cps-service", INCOME_SNAPSHOT, TODAY, 0.03).savingRate).toBe("10");
  });

  it("leaves everything editable, and notices edits", () => {
    const plan = planPreset("ce-q3", INCOME_SNAPSHOT, d("2021-01-01"), TODAY, 0.03)!;
    expect(editedYears(applied, plan)).toEqual([]);
    const edited = { ...applied, incomeByYear: { ...applied.incomeByYear, 2022: "70000" } };
    expect(editedYears(edited, plan)).toEqual([2022]);
    expect(parseForm(edited, d("2015-07-20"), d("2026-09-01"), TODAY).inputs?.incomeByYear?.[2022]).toBe(70_000);
  });

  it("does nothing for an unknown preset or a switch date that doesn't parse", () => {
    expect(applyPreset(form, "nope", INCOME_SNAPSHOT, TODAY, 0.03)).toBe(form);
    const bad = { ...form, switchDate: "" };
    expect(applyPreset(bad, "ce-q3", INCOME_SNAPSHOT, TODAY, 0.03)).toBe(bad);
  });

  it("a switch before the data starts uses the first data year (flagged)", () => {
    const plan = planPreset("ce-all", INCOME_SNAPSHOT, d("2014-06-01"), TODAY, 0.03)!;
    expect(plan.years[0]).toEqual({ year: 2014, usd: 60_448 - 6_349, kind: "before" });
  });

  it("database rows override the snapshot and add years (a new CE year with after-tax income ends the estimate)", () => {
    const merged = mergeSeries(INCOME_SNAPSHOT, [
      { seriesId: "CXUINCAFTTXLB0104M", year: 2024, value: 70_000 },
      ...["INCAFTTX", "INCBEFTX", "TOTALEXP", "INSPENSN"].map((item, i) => ({ seriesId: `CXU${item}LB0104M`, year: 2025, value: [72_000, 78_000, 69_000, 6_500][i] })),
    ]);
    expect(INCOME_SNAPSHOT.CXUINCAFTTXLB0104M[2024]).toBeUndefined(); // the snapshot itself is untouched
    const r = presetRows(preset("ce-q3"), merged);
    expect(r.at(-1)).toMatchObject({ year: 2025, takeHomeUsd: 72_000 - 6_500, estimated: false });
    expect(r.find((x) => x.year === 2024)).toMatchObject({ takeHomeUsd: 70_000 - 6_248, estimated: false });
  });
});

describe("saving-rate expenses", () => {
  const sched = { switchDay: d("2021-01-01"), endDay: d("2022-12-31"), frequency: "monthly" as const };

  it("expenses = that calendar year's income / 12 x (1 - rate), every month", () => {
    const events = buildSchedule({ ...sched, yearlyIncomeUsd: 60_000, incomeByYear: { 2022: 90_000 }, monthlyExpensesUsd: 3_500, savingRate: 0.2 });
    const expenses = events.filter((e) => e.kind === "expense");
    expect(expenses).toHaveLength(23); // Feb 2021 .. Dec 2022
    expect(expenses.filter((e) => e.day < d("2022-01-01")).every((e) => e.usd === 4_000)).toBe(true);
    expect(expenses.filter((e) => e.day >= d("2022-01-01")).every((e) => e.usd === 6_000)).toBe(true);
    expect(savingRateExpense(60_000, -0.5)).toBe(7_500); // negative rate: spend more than you earn
    expect(savingRateExpense(60_000, 1)).toBe(0);
  });

  it("in the projection, expenses follow income (the raise), not inflation", () => {
    const events = buildSchedule({
      switchDay: d("2026-01-01"),
      endDay: d("2028-02-15"),
      frequency: "monthly",
      yearlyIncomeUsd: 60_000,
      monthlyExpensesUsd: 0,
      savingRate: 0.1,
      growth: { baseYear: 2026, raise: 0.05, inflation: 0.5 },
    });
    const feb = (y: number) => events.find((e) => e.kind === "expense" && e.day === d(`${y}-02-01`))!.usd;
    expect(feb(2026)).toBeCloseTo(4_500, 6);
    expect(feb(2028)).toBeCloseTo(4_500 * 1.05 ** 2, 6);
  });

  it("the dollars baseline runs on the same flows: its cash = start + income - expenses", () => {
    const closes: DailyClose[] = [];
    for (let day = d("2021-01-01"); day <= d("2023-06-30"); day++) closes.push([day, 30_000 + (day % 50) * 100]);
    const prices = createPriceLookup(closes);
    const form = applyPreset({ ...DEFAULT_FORM, switchDate: "2021-01-01", capital: "5000" }, "ce-q3", INCOME_SNAPSHOT, prices.lastDay, 0.03);
    const inputs = parseForm(form, prices.firstDay, prices.lastDay - 30, prices.lastDay).inputs!;
    expect(inputs.savingRate).toBeCloseTo(0.045, 10);
    const result = runCalculator(inputs, prices);
    const events = buildSchedule({ ...inputs, endDay: prices.lastDay });
    const sum = (k: "income" | "expense") => events.filter((e) => e.kind === k).reduce((s, e) => s + e.usd, 0);
    expect(result.summary.totalIncomeUsd).toBeCloseTo(sum("income"), 4);
    expect(result.summary.totalExpensesUsd).toBeCloseTo(sum("expense"), 4);
    expect(result.summary.dollars.netWorthUsd).toBeCloseTo(5_000 + sum("income") - sum("expense"), 4);
    // In a full calendar year (2022: 26 bi-weekly paydays, 12 bills), exactly 4.5% of take-home is left over.
    const in2022 = (k: "income" | "expense") =>
      events.filter((e) => e.kind === k && e.day >= d("2022-01-01") && e.day <= d("2022-12-31")).reduce((s, e) => s + e.usd, 0);
    expect(in2022("income")).toBeCloseTo(Number(form.incomeByYear[2022]), 4);
    expect(1 - in2022("expense") / in2022("income")).toBeCloseTo(0.045, 10);
  });

  it("parseForm: the saving rate is validated only in its mode; the hidden fixed expenses never error", () => {
    const rate = { ...DEFAULT_FORM, expenseMode: "rate" as const, expenses: "oops", savingRate: "12.5" };
    const ok = parseForm(rate, d("2015-07-20"), d("2026-09-01"), TODAY);
    expect(ok.errors).toEqual({});
    expect(ok.inputs?.savingRate).toBe(0.125);
    expect(parseForm({ ...rate, savingRate: "150" }, d("2015-07-20"), d("2026-09-01"), TODAY).errors.savingRate).toBeTruthy();
    expect(parseForm({ ...DEFAULT_FORM, savingRate: "x" }, d("2015-07-20"), d("2026-09-01"), TODAY).inputs?.savingRate).toBeNull();
  });
});

describe("share links and saved scenarios carry the preset and the saving rate", () => {
  const form = applyPreset({ ...DEFAULT_FORM, switchDate: "2021-01-01" }, "ce-occ-service", INCOME_SNAPSHOT, TODAY, 0.03);
  const custom = { ...form, savingRate: "7.5" };

  it("round-trips through the URL", () => {
    const code = encodeShare({ mode: "estimates", settings: DEFAULT_SETTINGS_VALUES, buffer: "0", form: custom });
    const back = decodeShare(code)!;
    expect(back.form).toEqual(custom);
    expect(back.form).toMatchObject({ preset: "ce-occ-service", expenseMode: "rate", savingRate: "7.5" });
  });

  it("drops unknown presets and modes from hostile links", () => {
    const f = sanitizeForm({ preset: "<script>", expenseMode: "all", savingRate: 5 });
    expect(f).toMatchObject({ preset: "", expenseMode: "fixed", savingRate: DEFAULT_FORM.savingRate });
  });

  it("saved scenarios keep it (and older ones without it still load)", () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const list = addScenario([], { name: "Service, 7.5%", settings: DEFAULT_SETTINGS_VALUES, buffer: "0", income: scenarioIncomeOf(custom) }, new Date(0), "a");
    const old = addScenario(list, { name: "old", settings: DEFAULT_SETTINGS_VALUES, buffer: "0" }, new Date(0), "b");
    storeScenarios(storage, old);
    const [b, a] = loadScenarios(storage);
    expect(a.income).toEqual({ preset: "ce-occ-service", expenseMode: "rate", savingRate: "7.5" });
    expect(b.income).toBeUndefined();
  });

  it("a scenario with another preset runs on that preset; the same preset keeps your edits", () => {
    const mine = { ...form, incomeByYear: { ...form.incomeByYear, 2022: "1" } };
    const other = formWithScenarioIncome(mine, { preset: "ce-q5", expenseMode: "rate", savingRate: "30" }, INCOME_SNAPSHOT, TODAY, "3");
    expect(other.incomeByYear[2023]).toBe(String(Math.round(211_042 - 26_604)));
    expect(other.savingRate).toBe("30");
    const same = formWithScenarioIncome(mine, { preset: "ce-occ-service", expenseMode: "fixed", savingRate: "1" }, INCOME_SNAPSHOT, TODAY, "3");
    expect(same.incomeByYear[2022]).toBe("1");
    expect(same.expenseMode).toBe("fixed");
    expect(formWithScenarioIncome(mine, undefined, INCOME_SNAPSHOT, TODAY, "3")).toBe(mine);
  });

  it("a compared scenario's own inputs are what it runs on", () => {
    const closes: DailyClose[] = [];
    for (let day = d("2021-01-01"); day <= d("2023-06-30"); day++) closes.push([day, 40_000]);
    const prices = createPriceLookup(closes);
    const parse = (f: FormValues) => parseForm(f, prices.firstDay, prices.lastDay - 30, prices.lastDay).inputs!;
    const base = applyPreset({ ...DEFAULT_FORM, switchDate: "2021-01-01" }, "ce-q3", INCOME_SNAPSHOT, prices.lastDay, 0.03);
    const rich = formWithScenarioIncome(base, { preset: "ce-q5", expenseMode: "rate", savingRate: "30" }, INCOME_SNAPSHOT, prices.lastDay, "3");
    const settings: ModelSettings = { ...DEFAULT_MODEL_SETTINGS, tax: null, projection: { ...DEFAULT_MODEL_SETTINGS.projection, years: 0 } };
    const out = computeLabJob(
      { source: { kind: "estimates", inputs: parse(base) }, current: settings, compare: [{ id: "rich", settings, cashBufferUsd: 0, inputs: parse(rich) }] },
      prices,
    );
    const alone = runEstimateModel(parse(rich), settings, prices);
    expect(out.compared[0].endNetWorthUsd).toBeCloseTo(alone.result.summary.standard.netWorthUsd, 4);
    expect(out.compared[0].endNetWorthUsd).toBeGreaterThan(out.currentRow!.endNetWorthUsd * 5);
  });
});
