"use client";

/**
 * The analysis view (/standard/analysis): how sensitive the Bitcoin Standard
 * is to income, saving rate and switch date, and what it takes to reach a goal.
 *
 *   Heatmap         income x saving rate, colored by the outcome at a target date,
 *                   with the tipping line (lowest saving rate with no debt).
 *   Tipping points  that line as a table, and the knife edge: dollars per
 *                   percentage point of saving rate around it.
 *   Goal solver     "₿X / $Y by <year>": the take-home income needed (per price
 *                   scenario), and the saving rate needed at your income.
 *   Entry points    the same person switching at past peaks, bottoms and other dates.
 *
 * The setup (form + settings) comes from the parent (the same state as the
 * calculator's). Everything runs in a small worker pool (useSensPool.ts) on
 * the same engine as the calculator (lib/standard/sensitivity.ts), in lanes
 * that restart when their inputs change: the heatmap first (coarse cells,
 * then the rest, then the tipping points), then the goal solver, then the
 * entry points. The options (held by the parent, so they survive visiting
 * the other views) go into the URL hash with the setup, for sharing.
 */
import { type Dispatch, type SetStateAction, useEffect, useMemo, useState } from "react";
import { MiniHeatmap, SwitchDateChart, type SwitchPoint } from "./SensCharts";
import { colorScale, formatIncomeShort, formatMetric, formatRate, type HeatMarker, SensHeatmap } from "./SensHeatmap";
import { Field, MoneyInput, TextInput, useDebounced } from "./StandardForm";
import { Segmented } from "./StandardSettings";
import { CANCELLED, useSensPool } from "./useSensPool";
import { formatBtcAmount, formatDate, formatUsdCompact, formatUsdWhole } from "@/lib/format";
import {
  type AnalysisErrors,
  type AnalysisOptions,
  analysisHash,
  calculatorHref,
  type ParsedAnalysis,
  parseAnalysis,
  RATE_STEPS,
  targetYears,
} from "@/lib/standard/analysis";
import { type Day, isoFromDay } from "@/lib/standard/days";
import { type FormValues, parseForm } from "@/lib/standard/form";
import { planPreset, type SeriesMap } from "@/lib/standard/income/presets";
import type { ModelSettings } from "@/lib/standard/model";
import type { PriceLookup } from "@/lib/standard/prices";
import { SCENARIOS } from "@/lib/standard/projection";
import {
  entryPoints,
  type Flow,
  type Goal,
  incomeSteps,
  type Metric,
  METRICS,
  metricValue,
  monthlySwitchDays,
  type Outcome,
  rateSteps,
  type SensBase,
  settingsCovering,
  type SolveResult,
  targetDay,
  type TippingResult,
  gridOrder,
  type GridCell,
} from "@/lib/standard/sensitivity";
import { parseSettings, type SettingsErrors, type SettingsValues } from "@/lib/standard/settings";
import type { DailyClose } from "@/lib/standard/types";

const DEBOUNCE_MS = 300;
const METRIC_SHORT: { value: Metric; label: string }[] = [
  { value: "usd", label: "Net worth $" },
  { value: "sats", label: "In sats" },
  { value: "btc", label: "BTC held" },
];
const CHUNK = 6;
/** Typical Americans shown on the heatmap (BLS presets): latest take-home and the group's saving rate. */
const MARKER_PRESETS: [string, string][] = [
  ["ce-q1", "Q1"],
  ["ce-q2", "Q2"],
  ["ce-q3", "Q3"],
  ["ce-q4", "Q4"],
  ["ce-q5", "Q5"],
  ["cps-all", "Median worker"],
];

type Cells = (Outcome | null)[][];

// ---- Deriving everything from the inputs ------------------------------------------------------------

interface Derived {
  base: SensBase | null;
  /** Your take-home income and spending (the calculator's form; a per-year list counts as its flat amount). */
  income: number | null;
  flow: Flow | null;
  /** The analysis settings: the form's, with FIFO instead of Best unless "useBest". null = settings errors. */
  model: ModelSettings | null;
  bestRuns: boolean;
  parsed: ParsedAnalysis;
  errors: AnalysisErrors;
  target: AnalysisOptions["target"];
  tDay: Day;
  targetSettings: ModelSettings | null;
  incomes: number[];
  rates: number[];
  goalYear: number;
  goalDay: Day;
  goalFlow: Flow | null;
  /** Goal table rows: the four plain scenarios, plus your lab path if it has a stress test or typed prices. */
  scenarios: { key: string; label: string; settings: ModelSettings }[];
}

function analysisModel(values: SettingsValues, useBest: boolean): ModelSettings | null {
  const m = parseSettings(values).settings;
  if (!m) return null;
  return m.lotMethod === "best" && !useBest ? { ...m, lotMethod: "fifo" } : m;
}

function derive(form: FormValues, settings: SettingsValues, o: AnalysisOptions, prices: PriceLookup, maxSwitchDay: Day): Derived {
  const today = prices.lastDay;
  const { inputs } = parseForm({ ...form, perYear: false }, prices.firstDay, maxSwitchDay, today);
  const base: SensBase | null = inputs && {
    switchDay: inputs.switchDay,
    frequency: inputs.frequency,
    startCashUsd: inputs.startCashUsd,
    cashBufferUsd: inputs.cashBufferUsd,
    startBtc: inputs.startBtc,
    startBtcCostPerBtc: inputs.startBtcCostPerBtc,
  };
  const flow: Flow | null = inputs
    ? inputs.savingRate != null
      ? { kind: "rate", rate: inputs.savingRate }
      : { kind: "fixed", monthlyUsd: inputs.monthlyExpensesUsd }
    : null;
  const model = analysisModel(settings, o.useBest);
  const { parsed, errors } = parseAnalysis(o);
  const years = targetYears(today);
  const target = o.target === "today" || years.includes(o.target) ? o.target : "today";
  const tDay = targetDay(target, today);
  const goalYear = Math.min(Math.max(o.goalYear, years[0]), years[years.length - 1]);
  const goalDay = targetDay(goalYear, today);
  const scenarios: Derived["scenarios"] = [];
  for (const s of SCENARIOS) {
    const m = analysisModel({ ...settings, scenario: s.key, shock: null, overrides: {} }, o.useBest);
    if (m) scenarios.push({ key: s.key, label: s.label, settings: settingsCovering(m, goalDay, today) });
  }
  if (model && (settings.shock || Object.keys(settings.overrides).length > 0)) {
    scenarios.push({ key: "lab", label: "Your lab path", settings: settingsCovering(model, goalDay, today) });
  }
  return {
    base,
    income: inputs?.yearlyIncomeUsd ?? null,
    flow,
    model,
    bestRuns: model?.lotMethod === "best",
    parsed,
    errors,
    target,
    tDay,
    targetSettings: model && settingsCovering(model, tDay, today),
    incomes: errors.income ? [] : incomeSteps(parsed.incomeMin, parsed.incomeMax, 16),
    rates: errors.rate ? [] : rateSteps(parsed.rateMin, parsed.rateMax, parsed.rateStep),
    goalYear,
    goalDay,
    goalFlow:
      o.goalFlow === "rate"
        ? parsed.goalRate !== null
          ? { kind: "rate", rate: parsed.goalRate }
          : null
        : parsed.goalExpenses !== null
          ? { kind: "fixed", monthlyUsd: parsed.goalExpenses }
          : null,
    scenarios,
  };
}

/** Every other item plus the last (the coarse grid of the small multiples). */
const coarse = <T,>(xs: T[]) => xs.filter((_, i) => i % 2 === 0 || i === xs.length - 1);

// ---- Lane state ---------------------------------------------------------------------------------------

interface Timing {
  ms: number | null;
  runs: number;
}

interface HeatState {
  key: string;
  cells: Cells;
  tipping: (TippingResult | null)[];
  /** The tipping point at your income, and net worth 5 points below / above it. */
  you: TippingResult | null;
  youAround: [Outcome | null, Outcome | null] | null;
  coarseMs: number | null;
  cells_: Timing;
  tipping_: Timing;
  error: string | null;
}

interface GoalRow {
  income: SolveResult | null;
  rate: SolveResult | null;
}
interface GoalState {
  key: string;
  rows: Record<string, GoalRow>;
  timing: Timing;
  error: string | null;
}

interface EntriesState {
  key: string;
  focus: (Outcome | null)[];
  tipping: (TippingResult | null)[];
  mini: (Cells | null)[];
  line: (Outcome | null)[];
  timing: Timing;
  lineTiming: Timing;
  error: string | null;
}

const sameGrid = (cells: Cells, cols: number, rows: number) => cells.length === cols && (cols === 0 || cells[0].length === rows);
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---- The component ------------------------------------------------------------------------------------

export interface SensitivityAnalysisProps {
  closes: DailyClose[];
  prices: PriceLookup;
  incomeSeries: SeriesMap;
  form: FormValues;
  setForm: Dispatch<SetStateAction<FormValues>>;
  settings: SettingsValues;
  /** The calculator's latest switch date (the newest close minus a month). */
  maxSwitchDay: Day;
  /** The analysis options (restored from the hash by the parent). */
  options: AnalysisOptions;
  setOptions: Dispatch<SetStateAction<AnalysisOptions>>;
}

export function SensitivityAnalysis({ closes, prices, incomeSeries, form, setForm, settings, maxSwitchDay, options, setOptions }: SensitivityAnalysisProps) {
  const today = prices.lastDay;
  const pool = useSensPool(closes);
  const { run, cancel } = pool;
  const setOpt = <K extends keyof AnalysisOptions>(key: K, value: AnalysisOptions[K]) => setOptions((o) => ({ ...o, [key]: value }));

  // The setup and options in the address bar, so the page can be shared or bookmarked as it is
  // (after the parent restored them from the link: it does that right after the first render).
  useEffect(() => {
    const timer = setTimeout(() => {
      window.history.replaceState(null, "", window.location.pathname + window.location.search + analysisHash(form, settings, options));
    }, 400);
    return () => clearTimeout(timer);
  }, [form, settings, options]);

  const live = derive(form, settings, options, prices, maxSwitchDay); // for errors while typing
  const dForm = useDebounced(form, DEBOUNCE_MS);
  const dSettings = useDebounced(settings, DEBOUNCE_MS);
  const dOptions = useDebounced(options, DEBOUNCE_MS);
  const d = useMemo(() => derive(dForm, dSettings, dOptions, prices, maxSwitchDay), [dForm, dSettings, dOptions, prices, maxSwitchDay]);
  const entries = useMemo(() => entryPoints(prices), [prices]);
  const factor = d.bestRuns ? 2 : 1;

  // ---- Heatmap lane: cells (coarse first), then tipping points --------------------------------------
  const heatKey = useMemo(
    () =>
      d.base && d.targetSettings && d.incomes.length && d.rates.length && d.base.switchDay <= d.tDay
        ? JSON.stringify({ base: d.base, settings: d.targetSettings, target: d.tDay, incomes: d.incomes, rates: d.rates, income: d.income })
        : "",
    [d],
  );
  const [heat, setHeat] = useState<HeatState | null>(null);
  useEffect(() => {
    if (!heatKey) return;
    const job = JSON.parse(heatKey) as { base: SensBase; settings: ModelSettings; target: Day; incomes: number[]; rates: number[]; income: number | null };
    const { base, settings: s, target, incomes, rates } = job;
    let alive = true;
    const update = (f: (h: HeatState) => HeatState) => alive && setHeat((h) => (h && h.key === heatKey ? f(h) : h));
    const go = async () => {
      // Keep the old picture while the new one fills in (same grid), or start blank.
      setHeat((h) => ({
        key: heatKey,
        cells: h && sameGrid(h.cells, incomes.length, rates.length) ? h.cells : incomes.map(() => rates.map(() => null)),
        tipping: h && h.tipping.length === incomes.length ? h.tipping : incomes.map(() => null),
        you: null,
        youAround: null,
        coarseMs: null,
        cells_: { ms: null, runs: 0 },
        tipping_: { ms: null, runs: 0 },
        error: null,
      }));
      const t0 = performance.now();
      const local: Cells = incomes.map(() => rates.map(() => null));
      const chunks: GridCell[][] = [];
      for (const c of gridOrder(incomes.length, rates.length)) {
        const last = chunks[chunks.length - 1];
        if (last && last.length < CHUNK && last[0].phase === c.phase) last.push(c);
        else chunks.push([c]);
      }
      let coarseLeft = chunks.filter((ch) => ch[0].phase === 0).length;
      await Promise.all(
        chunks.map((ch) =>
          run({ kind: "eval", settings: s, target, jobs: ch.map((c) => ({ base, point: { incomeUsd: incomes[c.col], flow: { kind: "rate" as const, rate: rates[c.row] } } })) }, "heat", ch[0].phase).then(
            (res) => {
              ch.forEach((c, i) => (local[c.col][c.row] = res[i]));
              const coarseDone = ch[0].phase === 0 && --coarseLeft === 0 ? performance.now() - t0 : null;
              update((h) => {
                const cells = h.cells.map((col, ci) => (ch.some((c) => c.col === ci) ? col.slice() : col));
                ch.forEach((c, i) => (cells[c.col][c.row] = res[i]));
                return { ...h, cells, coarseMs: coarseDone ?? h.coarseMs };
              });
            },
          ),
        ),
      );
      if (!alive) return;
      update((h) => ({ ...h, cells: local, cells_: { ms: performance.now() - t0, runs: incomes.length * rates.length * (s.lotMethod === "best" ? 2 : 1) } }));

      const t1 = performance.now();
      let runs = 0;
      const per = s.lotMethod === "best" ? 2 : 1;
      const yours =
        job.income !== null
          ? run({ kind: "tipping", settings: s, target, base, incomeUsd: job.income, rates, debt: null, knife: true }, "heat", 2).then(async (t) => {
              runs += t.evaluations;
              update((h) => ({ ...h, you: t }));
              if (t.status !== "between" || t.rate === null) return;
              const around = await run(
                { kind: "eval", settings: s, target, jobs: [-0.05, 0.05].map((dr) => ({ base, point: { incomeUsd: job.income!, flow: { kind: "rate" as const, rate: t.rate! + dr } } })) },
                "heat",
                2,
              );
              runs += 2;
              update((h) => ({ ...h, youAround: [around[0], around[1]] }));
            })
          : Promise.resolve();
      await Promise.all([
        yours,
        ...incomes.map((incomeUsd, col) =>
          run({ kind: "tipping", settings: s, target, base, incomeUsd, rates, debt: local[col].map((o) => (o ? o.ranOutDay !== null : null)), knife: true }, "heat", 2).then((t) => {
            runs += t.evaluations;
            update((h) => {
              const tipping = h.tipping.slice();
              tipping[col] = t;
              return { ...h, tipping };
            });
          }),
        ),
      ]);
      update((h) => ({ ...h, tipping_: { ms: performance.now() - t1, runs: runs * per } }));
    };
    const timer = setTimeout(() => go().catch((e) => errorText(e) !== CANCELLED && update((h) => ({ ...h, error: errorText(e) }))), 0);
    return () => {
      alive = false;
      clearTimeout(timer);
      cancel("heat");
    };
  }, [heatKey, run, cancel]);

  // ---- Goal lane: required income (per scenario) and required saving rate at your income -----------------
  const goalKey = useMemo(
    () =>
      d.base && d.parsed.goal && d.goalFlow && d.scenarios.length
        ? JSON.stringify({ base: d.base, goal: d.parsed.goal, flow: d.goalFlow, target: d.goalDay, scenarios: d.scenarios, income: d.income })
        : "",
    [d],
  );
  const [goal, setGoal] = useState<GoalState | null>(null);
  useEffect(() => {
    if (!goalKey) return;
    const job = JSON.parse(goalKey) as { base: SensBase; goal: Goal; flow: Flow; target: Day; scenarios: Derived["scenarios"]; income: number | null };
    let alive = true;
    const update = (f: (g: GoalState) => GoalState) => alive && setGoal((g) => (g && g.key === goalKey ? f(g) : g));
    const go = async () => {
      setGoal({ key: goalKey, rows: {}, timing: { ms: null, runs: 0 }, error: null });
      const t0 = performance.now();
      let runs = 0;
      const set = (key: string, part: keyof GoalRow, r: SolveResult, per: number) => {
        runs += r.evaluations * per;
        update((g) => ({ ...g, rows: { ...g.rows, [key]: { ...{ income: null, rate: null }, ...g.rows[key], [part]: r } } }));
      };
      await Promise.all(
        job.scenarios.flatMap(({ key, settings: s }) => {
          const per = s.lotMethod === "best" ? 2 : 1;
          const common = { settings: s, target: job.target, base: job.base, goal: job.goal };
          return [
            run({ kind: "solveIncome", ...common, flow: job.flow }, "goal", 2).then((r) => set(key, "income", r, per)),
            ...(job.income !== null ? [run({ kind: "solveRate", ...common, incomeUsd: job.income }, "goal", 2).then((r) => set(key, "rate", r, per))] : []),
          ];
        }),
      );
      update((g) => ({ ...g, timing: { ms: performance.now() - t0, runs } }));
    };
    const timer = setTimeout(() => go().catch((e) => errorText(e) !== CANCELLED && update((g) => ({ ...g, error: errorText(e) }))), 0);
    return () => {
      alive = false;
      clearTimeout(timer);
      cancel("goal");
    };
  }, [goalKey, run, cancel]);

  // ---- Entry points lane: your outcome, tipping point and a small heatmap per switch date; then the line ----------
  const miniIncomes = useMemo(() => coarse(d.incomes), [d.incomes]);
  const miniRates = useMemo(() => coarse(d.rates), [d.rates]);
  const lineDays = useMemo(() => monthlySwitchDays(prices, Math.min(d.tDay, today)), [prices, d.tDay, today]);
  const entriesKey = useMemo(
    () =>
      d.base && d.targetSettings && d.income !== null && d.flow && miniIncomes.length && miniRates.length
        ? JSON.stringify({ base: d.base, settings: d.targetSettings, target: d.tDay, income: d.income, flow: d.flow, days: entries.map((e) => e.day), miniIncomes, miniRates, lineDays })
        : "",
    [d, entries, miniIncomes, miniRates, lineDays],
  );
  const [ent, setEnt] = useState<EntriesState | null>(null);
  useEffect(() => {
    if (!entriesKey) return;
    const job = JSON.parse(entriesKey) as {
      base: SensBase;
      settings: ModelSettings;
      target: Day;
      income: number;
      flow: Flow;
      days: Day[];
      miniIncomes: number[];
      miniRates: number[];
      lineDays: Day[];
    };
    const { settings: s, target } = job;
    const per = s.lotMethod === "best" ? 2 : 1;
    const at = (day: Day): SensBase => ({ ...job.base, switchDay: day });
    let alive = true;
    const update = (f: (e: EntriesState) => EntriesState) => alive && setEnt((e) => (e && e.key === entriesKey ? f(e) : e));
    const go = async () => {
      const n = job.days.length;
      setEnt({
        key: entriesKey,
        focus: job.days.map(() => null),
        tipping: job.days.map(() => null),
        mini: job.days.map(() => null),
        line: job.lineDays.map(() => null),
        timing: { ms: null, runs: 0 },
        lineTiming: { ms: null, runs: 0 },
        error: null,
      });
      const t0 = performance.now();
      let runs = 0;
      const valid = job.days.map((day) => day <= target);
      const focus = run({ kind: "eval", settings: s, target, jobs: job.days.map((day) => ({ base: at(day), point: { incomeUsd: job.income, flow: job.flow } })) }, "entries", 2).then((res) => {
        runs += n * per;
        update((e) => ({ ...e, focus: res }));
      });
      const tips = job.days.map((day, i) =>
        valid[i]
          ? run({ kind: "tipping", settings: s, target, base: at(day), incomeUsd: job.income, rates: job.miniRates, debt: null, knife: false }, "entries", 3).then((t) => {
              runs += t.evaluations * per;
              update((e) => {
                const tipping = e.tipping.slice();
                tipping[i] = t;
                return { ...e, tipping };
              });
            })
          : Promise.resolve(),
      );
      const minis = job.days.map((day, i) =>
        valid[i]
          ? run(
              {
                kind: "eval",
                settings: s,
                target,
                jobs: job.miniIncomes.flatMap((incomeUsd) => job.miniRates.map((rate) => ({ base: at(day), point: { incomeUsd, flow: { kind: "rate" as const, rate } } }))),
              },
              "entries",
              3,
            ).then((res) => {
              runs += res.length * per;
              const cells: Cells = job.miniIncomes.map((_, c) => res.slice(c * job.miniRates.length, (c + 1) * job.miniRates.length));
              update((e) => {
                const mini = e.mini.slice();
                mini[i] = cells;
                return { ...e, mini };
              });
            })
          : Promise.resolve(),
      );
      await Promise.all([focus, ...tips, ...minis]);
      update((e) => ({ ...e, timing: { ms: performance.now() - t0, runs } }));

      const t1 = performance.now();
      const lineChunks: number[][] = [];
      for (let i = 0; i < job.lineDays.length; i += 12) lineChunks.push(Array.from({ length: Math.min(12, job.lineDays.length - i) }, (_, k) => i + k));
      await Promise.all(
        lineChunks.map((idx) =>
          run({ kind: "eval", settings: s, target, jobs: idx.map((i) => ({ base: at(job.lineDays[i]), point: { incomeUsd: job.income, flow: job.flow } })) }, "entries", 4).then((res) =>
            update((e) => {
              const line = e.line.slice();
              idx.forEach((i, k) => (line[i] = res[k]));
              return { ...e, line };
            }),
          ),
        ),
      );
      update((e) => ({ ...e, lineTiming: { ms: performance.now() - t1, runs: job.lineDays.length * per } }));
    };
    const timer = setTimeout(() => go().catch((e) => errorText(e) !== CANCELLED && update((x) => ({ ...x, error: errorText(e) }))), 0);
    return () => {
      alive = false;
      clearTimeout(timer);
      cancel("entries");
    };
  }, [entriesKey, run, cancel]);

  // ---- Rendering helpers --------------------------------------------------------------------------------
  const heatFresh = heat && heat.key === heatKey ? heat : null;
  const metric = options.metric;
  const vsDollars = options.vsDollars;
  const targetLabel = d.target === "today" ? `today (${formatDate(isoFromDay(today))})` : `Dec 31, ${d.target} (projected)`;
  const taxed = !!d.model?.tax;
  const raise = d.model?.projection.raise ?? 0;

  const markers: HeatMarker[] = useMemo(() => {
    if (!d.base) return [];
    const out: HeatMarker[] = [];
    for (const [id, label] of MARKER_PRESETS) {
      const plan = planPreset(id, incomeSeries, d.base.switchDay, today, raise);
      const last = plan?.years[plan.years.length - 1];
      if (plan && last) out.push({ label, incomeUsd: last.usd, rate: plan.savingRatePct / 100 });
    }
    if (d.income !== null && d.flow?.kind === "rate") out.push({ label: "You", incomeUsd: d.income, rate: d.flow.rate });
    return out;
  }, [d.base, d.income, d.flow, incomeSeries, today, raise]);

  const hrefFor = (col: number, row: number) =>
    d.base ? calculatorHref(form, settings, { incomeUsd: d.incomes[col], ratePct: d.rates[row] * 100, switchDay: d.base.switchDay }, { maxSwitchDay, today, targetDay: d.tDay }) : "/standard";

  const switchTo = (day: Day) => setForm((f) => ({ ...f, switchDate: isoFromDay(Math.min(Math.max(day, prices.firstDay), maxSwitchDay)) }));

  const setupProblem = !live.base ? "Fix the highlighted fields in your setup first." : !live.model ? "Fix the highlighted settings first." : null;

  return (
    <div className="flex flex-col gap-6">
      {setupProblem && <p className="rounded-lg border border-down/50 bg-down/10 p-3 text-sm text-down">{setupProblem}</p>}
      {form.perYear && (
        <p className="rounded-lg border border-line p-3 text-xs text-muted">
          Your income changes year by year in the calculator; the analysis uses one flat take-home amount ({live.income !== null ? formatUsdWhole(live.income) : "?"}/yr, growing by
          the raise in projected years).
        </p>
      )}

      {/* ---- Heatmap ---- */}
      <section id="heatmap" className="flex flex-col gap-3 rounded-xl border border-line bg-card p-4 sm:p-5" aria-labelledby="heatmap-title">
        <div className="flex flex-col gap-1">
          <h2 id="heatmap-title" className="text-lg font-semibold">
            Income × saving rate
          </h2>
          <p className="text-sm text-muted">
            Switching on {d.base ? formatDate(isoFromDay(d.base.switchDay)) : "?"}: {METRICS.find((m) => m.value === metric)!.label.toLowerCase()} {targetLabel}
            {vsDollars ? ", minus staying in dollars" : ""}. The white line is the tipping point: the lowest saving rate that never goes into debt.
          </p>
        </div>
        <HeatControls options={options} setOpt={setOpt} errors={live.errors} today={today} />
        {!heatKey && d.base && d.base.switchDay > d.tDay ? (
          <p className="text-sm text-muted">The switch date is after the target date: pick a later target.</p>
        ) : heat && d.incomes.length && d.rates.length ? (
          <>
            <SensHeatmap
              incomes={d.incomes}
              rates={d.rates}
              cells={sameGrid(heat.cells, d.incomes.length, d.rates.length) ? heat.cells : d.incomes.map(() => d.rates.map(() => null))}
              metric={metric}
              vsDollars={vsDollars}
              tipping={heat.tipping.length === d.incomes.length ? heat.tipping : []}
              markers={markers}
              hrefFor={hrefFor}
              targetLabel={targetLabel}
              taxed={taxed}
            />
            {heat?.error && <p className="text-sm text-down">Something went wrong: {heat.error}</p>}
          </>
        ) : (
          <div className="h-80 animate-pulse rounded-lg bg-bg" />
        )}
        <p className="text-xs text-muted">
          Flat take-home income (growing by your {formatRate(raise)} raise in projected years), spending = take-home × (1 − saving rate), monthly; your starting capital, buffer and
          BTC as set. Q1–Q5: households by income (BLS CE), at their latest take-home and average saving rate.
          {settings.lotMethod === "best" && !options.useBest && " Lot method: FIFO here (Best runs every simulation twice); tick “Use Best” for the exact numbers."}
        </p>
      </section>

      {/* ---- Tipping points ---- */}
      <TippingSection heat={heatFresh} incomes={d.incomes} income={d.income} targetLabel={targetLabel} />

      {/* ---- Goal solver ---- */}
      <GoalSection options={options} setOpt={setOpt} errors={live.errors} d={d} goal={goal && goal.key === goalKey ? goal : null} today={today} />

      {/* ---- Entry points ---- */}
      <section id="entry-points" className="flex flex-col gap-3 rounded-xl border border-line bg-card p-4 sm:p-5" aria-labelledby="entry-title">
        <div className="flex flex-col gap-1">
          <h2 id="entry-title" className="text-lg font-semibold">
            Entry points
          </h2>
          <p className="text-sm text-muted">
            The same person ({d.income !== null ? formatUsdWhole(d.income) : "?"}/yr,{" "}
            {d.flow ? (d.flow.kind === "rate" ? `saving ${formatRate(d.flow.rate)}` : `spending ${formatUsdWhole(d.flow.monthlyUsd)}/mo`) : "?"}) switching at different times;{" "}
            {METRICS.find((m) => m.value === metric)!.label.toLowerCase()} {targetLabel}. Peaks and bottoms are the highest and lowest daily closes of that year. Click one to use its
            date.
          </p>
        </div>
        <EntryGrid
          entries={entries}
          ent={ent && ent.key === entriesKey ? ent : null}
          prices={prices}
          tDay={d.tDay}
          metric={metric}
          vsDollars={vsDollars}
          rates={miniRates}
          selectedDay={d.base?.switchDay ?? null}
          onPick={switchTo}
          maxSwitchDay={maxSwitchDay}
        />
        {ent && ent.key === entriesKey && (
          <SwitchDateChart
            points={lineDays.flatMap((day, i): SwitchPoint[] => {
              const o = ent.line[i];
              return o ? [{ day, value: metricValue(o, metric, vsDollars), ranOut: o.ranOutDay !== null }] : [];
            })}
            entries={entries.filter((e) => e.kind !== "today").map((e) => ({ label: e.label, day: e.day }))}
            metric={metric}
            selectedDay={d.base?.switchDay ?? null}
            onPick={switchTo}
            caption={`Outcome ${targetLabel} by switch date (the 1st of every month; symmetric log scale). Red dots: BTC ran out at some point. Blue lines: the entry points above. Click to use that date.`}
          />
        )}
      </section>

      <Timings heat={heatFresh} goal={goal && goal.key === goalKey ? goal : null} ent={ent && ent.key === entriesKey ? ent : null} workers={pool.size} factor={factor} />

      <aside className="rounded-xl border border-line p-4 text-xs leading-relaxed text-muted" aria-label="Disclaimer">
        <p className="font-medium text-white">Not financial advice.</p>
        <p className="mt-1">
          A what-if on BTC&apos;s real daily closes up to {formatDate(isoFromDay(today))}; later dates follow the assumed price path (scenario CAGR, cycle, your lab&apos;s stress tests and
          typed prices), which is a guess, not a forecast. Income is take-home (after income tax), flat, converted to BTC on each payday; expenses are paid by selling BTC, with
          capital-gains tax ({taxed ? "as set in your tax settings" : "off"}) paid each April 15. No fees, spreads or interest; debt is simply a negative balance. Small changes in
          the saving rate can swing the result a lot near the tipping point: treat every number as a rough sketch.
        </p>
      </aside>
    </div>
  );
}

// ---- Heatmap controls -----------------------------------------------------------------------------------------

function HeatControls({
  options: o,
  setOpt,
  errors,
  today,
}: {
  options: AnalysisOptions;
  setOpt: <K extends keyof AnalysisOptions>(key: K, value: AnalysisOptions[K]) => void;
  errors: AnalysisErrors;
  today: Day;
}) {
  const years = targetYears(today);
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 md:grid-cols-[minmax(11rem,auto)_minmax(17rem,1fr)] md:items-end">
        <Field id="sens-target" label="Target date">
          <select
            id="sens-target"
            value={String(o.target)}
            onChange={(e) => setOpt("target", e.target.value === "today" ? "today" : Number(e.target.value))}
            className="w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm focus:ring-2 focus:ring-btc focus:outline-none"
          >
            <option value="today">Today (real prices)</option>
            {years.map((y) => (
              <option key={y} value={y}>
                Dec 31, {y} (projected)
              </option>
            ))}
          </select>
        </Field>
        <Field id="sens-metric" label="Color by">
          <Segmented options={METRIC_SHORT} value={o.metric} onChange={(m) => setOpt("metric", m)} label="Color by" cols="grid-cols-3" />
        </Field>
        <label className="flex items-center gap-2 text-sm md:col-span-2">
          <input type="checkbox" checked={o.vsDollars} onChange={(e) => setOpt("vsDollars", e.target.checked)} className="accent-btc" data-testid="vs-dollars" />
          Difference vs staying in dollars
        </label>
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer text-muted hover:text-white">Grid: incomes, saving rates, lot method</summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field id="sens-inc" label="Take-home income range ($/yr)" error={errors.income}>
            <div className="flex items-center gap-2">
              <MoneyInput id="sens-inc" value={o.incomeMin} onChange={(v) => setOpt("incomeMin", v)} invalid={!!errors.income} small />
              <span className="text-muted">to</span>
              <MoneyInput id="sens-inc-max" label="Highest take-home income" value={o.incomeMax} onChange={(v) => setOpt("incomeMax", v)} invalid={!!errors.income} small />
            </div>
          </Field>
          <Field id="sens-rate" label="Saving rate range (%), step" error={errors.rate}>
            <div className="flex items-center gap-2">
              <TextInput id="sens-rate" value={o.rateMin} onChange={(v) => setOpt("rateMin", v)} invalid={!!errors.rate} small />
              <span className="text-muted">to</span>
              <TextInput id="sens-rate-max" label="Highest saving rate" value={o.rateMax} onChange={(v) => setOpt("rateMax", v)} invalid={!!errors.rate} small />
              <select
                aria-label="Step"
                value={o.rateStep}
                onChange={(e) => setOpt("rateStep", e.target.value)}
                className="rounded-lg border border-line bg-bg px-2 py-1.5 text-sm"
              >
                {RATE_STEPS.map((s) => (
                  <option key={s} value={s}>
                    {s} pt
                  </option>
                ))}
              </select>
            </div>
          </Field>
          <label className="flex items-start gap-2 text-sm sm:col-span-2">
            <input type="checkbox" checked={o.useBest} onChange={(e) => setOpt("useBest", e.target.checked)} className="mt-0.5 accent-btc" />
            <span>
              Use Best (FIFO and HIFO, keep the winner) when your lot method is Best
              <span className="block text-xs text-muted">Exact, but twice the simulations. Otherwise the analysis uses FIFO.</span>
            </span>
          </label>
        </div>
      </details>
    </div>
  );
}

// ---- Tipping points -----------------------------------------------------------------------------------------------

function tippingText(t: TippingResult | null): string {
  if (!t) return "…";
  if (t.status === "always") return "never in debt";
  if (t.status === "never") return "always in debt";
  return formatRate(t.rate!);
}

function TippingSection({ heat, incomes, income, targetLabel }: { heat: HeatState | null; incomes: number[]; income: number | null; targetLabel: string }) {
  const you = heat?.you ?? null;
  const knife = you?.knife ?? null;
  const tipping = heat && heat.tipping.length === incomes.length ? heat.tipping : null;
  // The row closest to your income (log distance).
  const near = income !== null && incomes.length ? incomes.reduce((b, x, i) => (Math.abs(Math.log(x / income)) < Math.abs(Math.log(incomes[b] / income)) ? i : b), 0) : -1;
  return (
    <section id="tipping" className="flex flex-col gap-3 rounded-xl border border-line bg-card p-4 sm:p-5" aria-labelledby="tipping-title">
      <h2 id="tipping-title" className="text-lg font-semibold">
        Tipping points &amp; the knife edge
      </h2>
      <div className="rounded-lg border border-line bg-bg p-3 text-sm" data-testid="knife-edge">
        {income === null ? (
          <p className="text-muted">Enter your take-home income to see your own tipping point.</p>
        ) : !you ? (
          <p className="text-muted">Finding your tipping point…</p>
        ) : you.status !== "between" ? (
          <p>
            At {formatUsdWhole(income)}/yr you are <strong>{you.status === "always" ? "never in debt" : "in debt even saving everything"}</strong> through {targetLabel}.
          </p>
        ) : (
          <>
            <p>
              At <strong>{formatUsdWhole(income)}</strong>/yr the tipping point is a <strong className="text-btc">{formatRate(you.rate!)}</strong> saving rate: spend more than{" "}
              {formatUsdWhole((income / 12) * (1 - you.rate!))}/month and BTC runs out before {targetLabel}.
            </p>
            {knife && (
              <p className="mt-2">
                One point below it you end at <span className="font-mono text-down">{formatUsdWhole(knife.belowUsd)}</span>; one point above, at{" "}
                <span className="font-mono text-btc">{formatUsdWhole(knife.aboveUsd)}</span>: <strong>{formatUsdWhole(knife.perPointUsd)} per percentage point</strong> of saving rate.
                {heat?.youAround?.[0] && heat.youAround[1] && (
                  <>
                    {" "}
                    Five points either side: <span className="font-mono">{formatUsdWhole(heat.youAround[0].netWorthUsd)}</span> vs{" "}
                    <span className="font-mono">{formatUsdWhole(heat.youAround[1].netWorthUsd)}</span>.
                  </>
                )}
              </p>
            )}
            {you.nonMonotonic && <p className="mt-2 text-xs text-muted">Saving more doesn&apos;t always help here (taxes and timing); this is the lowest rate that works.</p>}
          </>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[34rem] text-right text-sm" data-testid="tipping-table">
          <thead className="text-xs text-muted">
            <tr className="border-b border-line">
              <th className="py-2 text-left font-medium">Take-home / yr</th>
              <th className="font-medium">Tipping point</th>
              <th className="font-medium">Max spending / mo</th>
              <th className="font-medium">1 pt below</th>
              <th className="font-medium">1 pt above</th>
              <th className="font-medium">$ per point</th>
            </tr>
          </thead>
          <tbody className="font-mono">
            {incomes.map((inc, i) => {
              const t = tipping?.[i] ?? null;
              return (
                <tr key={inc} className={`border-b border-line/50 ${i === near ? "bg-btc/10" : ""}`}>
                  <td className="py-1.5 text-left">
                    {formatIncomeShort(inc)}
                    {i === near && <span className="ml-1 font-sans text-[10px] text-btc">≈ you</span>}
                  </td>
                  <td className={t?.status === "never" ? "text-down" : ""}>
                    {tippingText(t)}
                    {t?.nonMonotonic ? "*" : ""}
                  </td>
                  <td>{t?.status === "between" ? formatUsdWhole((inc / 12) * (1 - t.rate!)) : "–"}</td>
                  <td className="text-down">{t?.knife ? formatUsdWhole(t.knife.belowUsd) : "–"}</td>
                  <td className="text-btc">{t?.knife ? formatUsdWhole(t.knife.aboveUsd) : "–"}</td>
                  <td>{t?.knife ? formatUsdWhole(t.knife.perPointUsd) : "–"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted">
        Tipping point: the lowest saving rate (to 0.1 point) at which BTC never runs out from the switch to {targetLabel} (searched from −200% to 100%). Max spending is the first
        year&apos;s. 1 pt below / above: net worth after tax at the tipping point ∓ 1 percentage point. * saving more didn&apos;t always help.
      </p>
    </section>
  );
}

// ---- Goal solver ----------------------------------------------------------------------------------------------------

function goalAmountText(g: Goal | null): string {
  if (!g) return "?";
  return g.kind === "btc" ? formatBtcAmount(g.amount, 8).replace(/\.?0+$/, "") : formatUsdWhole(g.amount);
}

function GoalSection({
  options: o,
  setOpt,
  errors,
  d,
  goal,
  today,
}: {
  options: AnalysisOptions;
  setOpt: <K extends keyof AnalysisOptions>(key: K, value: AnalysisOptions[K]) => void;
  errors: AnalysisErrors;
  d: Derived;
  goal: GoalState | null;
  today: Day;
}) {
  const years = targetYears(today);
  const g = d.parsed.goal;
  const flowText = d.goalFlow ? (d.goalFlow.kind === "rate" ? `saving ${formatRate(d.goalFlow.rate)}` : `spending ${formatUsdWhole(d.goalFlow.monthlyUsd)}/month`) : "?";
  const mainKey = d.scenarios.some((s) => s.key === "lab") ? "lab" : (d.model?.projection.scenario ?? "base");
  const main = goal?.rows[mainKey]?.income ?? null;
  return (
    <section id="goal" className="flex flex-col gap-3 rounded-xl border border-line bg-card p-4 sm:p-5" aria-labelledby="goal-title">
      <h2 id="goal-title" className="text-lg font-semibold">
        Goal solver
      </h2>
      <div className="flex flex-wrap items-end gap-x-3 gap-y-2 text-sm">
        <span className="pb-2">I want</span>
        <div className="w-28">
          <Segmented
            options={[
              { value: "btc", label: "₿" },
              { value: "usd", label: "$" },
            ]}
            value={o.goalKind}
            onChange={(k) => setOpt("goalKind", k)}
            label="Goal in BTC or dollars"
            cols="grid-cols-2"
          />
        </div>
        <div className="w-36">
          <TextInput
            id="goal-amount"
            label="Goal amount"
            value={o.goalAmount}
            onChange={(v) => setOpt("goalAmount", v)}
            invalid={!!errors.goalAmount}
            prefix={o.goalKind === "btc" ? "₿" : "$"}
            small
          />
        </div>
        <span className="pb-2">{o.goalKind === "btc" ? "held" : "net worth after tax"} by the end of</span>
        <select
          aria-label="Goal year"
          value={d.goalYear}
          onChange={(e) => setOpt("goalYear", Number(e.target.value))}
          className="rounded-lg border border-line bg-bg px-2 py-1.5 text-sm"
        >
          {years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
        <span className="pb-2">switching on {d.base ? formatDate(isoFromDay(d.base.switchDay)) : "?"}, with a</span>
        <div className="w-56">
          <Segmented
            options={[
              { value: "rate", label: "Saving rate" },
              { value: "fixed", label: "Fixed spending" },
            ]}
            value={o.goalFlow}
            onChange={(f) => setOpt("goalFlow", f)}
            label="Spending"
            cols="grid-cols-2"
          />
        </div>
        <div className="relative w-28">
          {o.goalFlow === "rate" ? (
            <>
              <TextInput id="goal-rate" label="Saving rate for the goal" value={o.goalRate} onChange={(v) => setOpt("goalRate", v)} invalid={!!errors.goalRate} small />
              <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-muted">%</span>
            </>
          ) : (
            <MoneyInput id="goal-exp" value={o.goalExpenses} onChange={(v) => setOpt("goalExpenses", v)} invalid={!!errors.goalExpenses} small />
          )}
        </div>
        {o.goalFlow === "fixed" && <span className="pb-2">/ month</span>}
      </div>
      {(errors.goalAmount || errors.goalRate || errors.goalExpenses) && (
        <p className="text-xs text-down">{errors.goalAmount ?? errors.goalRate ?? errors.goalExpenses}</p>
      )}

      <div className="rounded-lg border border-line bg-bg p-3 text-sm" data-testid="goal-answer">
        {!main ? (
          <p className="text-muted">Solving…</p>
        ) : (
          <SolveSentence r={main} income={d.income} goal={g} flowText={flowText} year={d.goalYear} />
        )}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[36rem] text-right text-sm" data-testid="goal-table">
          <thead className="text-xs text-muted">
            <tr className="border-b border-line">
              <th className="py-2 text-left font-medium">Price path</th>
              <th className="font-medium">BTC on Dec 31, {d.goalYear}</th>
              <th className="font-medium">Take-home needed ({flowText})</th>
              <th className="font-medium">vs your {d.income !== null ? formatIncomeShort(d.income) : "income"}</th>
              <th className="font-medium">Saving rate needed at your income</th>
            </tr>
          </thead>
          <tbody className="font-mono">
            {d.scenarios.map((s) => {
              const row = goal?.rows[s.key];
              const r = row?.income ?? null;
              const price = r?.outcome?.btcUsd ?? row?.rate?.outcome?.btcUsd ?? null;
              return (
                <tr key={s.key} className={`border-b border-line/50 ${s.key === mainKey ? "bg-btc/10" : ""}`}>
                  <td className="py-1.5 text-left font-sans">
                    {s.label}
                    {s.key !== "lab" && <span className="ml-1 text-xs text-muted">{Math.round(s.settings.projection.cagr * 100)}%/yr</span>}
                  </td>
                  <td>{price !== null ? formatUsdWhole(price) : "…"}</td>
                  <td>{solvedText(r, "income")}</td>
                  <td>{r && d.income !== null ? diffText(r, d.income) : "–"}</td>
                  <td>{d.income === null ? "–" : solvedText(row?.rate ?? null, "rate")}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted">
        Solved by bisection on the full simulation (incomes from $0 to $5M, saving rates from −100% to 100%), with the same taxes, lot method, capital and buffer. A goal in BTC
        gets <em>cheaper</em> when BTC grows slower: each paycheck buys more coins. Plain scenarios ignore your lab&apos;s stress tests and typed prices (see “Your lab path” when
        you have them). Heads-up: the answer is the <em>lowest</em> value that reaches the goal; when more income doesn&apos;t always help (marked *), higher values may fall short
        again.
      </p>
    </section>
  );
}

function solvedText(r: SolveResult | null, kind: "income" | "rate"): string {
  if (!r) return "…";
  const fmt = (x: number) => (kind === "income" ? formatUsdWhole(x) : formatRate(x));
  const star = r.nonMonotonic ? "*" : "";
  if (r.status === "solved") return fmt(r.value!) + star;
  if (r.status === "already") return `any (${kind === "income" ? "$0" : "−100%"} is enough)`;
  if (r.status === "n/a") return "n/a";
  return kind === "income" ? "over $5M" : "not reachable";
}

function diffText(r: SolveResult, income: number): string {
  if (r.status === "already") return "already there";
  if (r.status !== "solved") return "–";
  const diff = r.value! - income;
  if (diff <= 0) return `enough (${formatUsdCompact(-diff)} spare)`;
  return `+${formatUsdWhole(diff)} (+${Math.round((diff / income) * 100)}%)`;
}

function SolveSentence({ r, income, goal, flowText, year }: { r: SolveResult; income: number | null; goal: Goal | null; flowText: string; year: number }) {
  const want = `${goalAmountText(goal)} by the end of ${year}`;
  if (r.status === "n/a") return <p className="text-muted">The switch date is after the goal date.</p>;
  if (r.status === "already") return <p>Your starting money alone gets you {want}, even with no income.</p>;
  if (r.status === "infeasible")
    return (
      <p>
        Not reachable {flowText} with up to $5M a year
        {r.best ? ` (the most it gets to is ${goal?.kind === "btc" ? formatBtcAmount(r.best.achieved, 4) : formatUsdWhole(r.best.achieved)})` : ""}. Try a higher saving
        rate or a later year.
      </p>
    );
  const need = r.value!;
  return (
    <p>
      For {want}, {flowText}, you&apos;d need about <strong className="text-btc">{formatUsdWhole(need)}</strong> a year of take-home pay
      {income !== null &&
        (need > income ? (
          <>
            : <strong>{formatUsdWhole(need - income)} more</strong> than your {formatUsdWhole(income)} (+{Math.round(((need - income) / income) * 100)}%).
          </>
        ) : (
          <>. Your {formatUsdWhole(income)} is enough.</>
        ))}
      {income === null && "."}
      {r.nonMonotonic && <span className="block text-xs text-muted">* More income didn&apos;t always help here; this is the lowest amount that works.</span>}
    </p>
  );
}

// ---- Entry points ----------------------------------------------------------------------------------------------------

function EntryGrid({
  entries,
  ent,
  prices,
  tDay,
  metric,
  vsDollars,
  rates,
  selectedDay,
  onPick,
  maxSwitchDay,
}: {
  entries: ReturnType<typeof entryPoints>;
  ent: EntriesState | null;
  prices: PriceLookup;
  tDay: Day;
  metric: Metric;
  vsDollars: boolean;
  rates: number[];
  selectedDay: Day | null;
  onPick: (day: Day) => void;
  maxSwitchDay: Day;
}) {
  // One color scale for all the small maps, so they compare.
  const scale = useMemo(() => colorScale((ent?.mini ?? []).flatMap((m) => (m ?? []).flat().flatMap((o) => (o ? [metricValue(o, metric, vsDollars)] : [])))), [ent, metric, vsDollars]);
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="entry-grid">
      {entries.map((e, i) => {
        const o = ent?.focus[i] ?? null;
        const t = ent?.tipping[i] ?? null;
        const after = e.day > tDay;
        const pickable = e.day <= maxSwitchDay;
        const selected = selectedDay === e.day;
        return (
          <li key={e.id}>
            <button
              type="button"
              disabled={!pickable}
              onClick={() => onPick(e.day)}
              className={`flex w-full flex-col gap-1.5 rounded-lg border p-2 text-left ${selected ? "border-btc" : "border-line"} ${pickable ? "hover:border-white/50" : "cursor-default"}`}
              title={pickable ? "Use this switch date" : "Projection only: the calculator needs a month of history after the switch"}
            >
              <span className="text-sm font-medium">{e.label}</span>
              <span className="font-mono text-[10px] text-muted">
                {e.kind === "today" ? "projection only" : isoFromDay(e.day)} · BTC {formatUsdWhole(prices.closeOn(e.day))}
              </span>
              {after ? (
                <span className="text-xs text-muted">Pick a future target to see this one.</span>
              ) : (
                <>
                  <span className={`font-mono text-sm ${o && metricValue(o, metric, vsDollars) < 0 ? "text-down" : "text-btc"}`}>{o ? formatMetric(metricValue(o, metric, vsDollars), metric) : "…"}</span>
                  <span className="text-[10px] text-muted">
                    {o ? `${formatBtcAmount(o.btc, 2)} · ${formatUsdCompact(o.dollarsUsd)} if in dollars` : ""}
                    {o?.ranOutDay != null ? " · ran out" : ""}
                  </span>
                  <span className="text-[10px] text-muted">Tipping point: {tippingText(t)}</span>
                  {ent?.mini[i] ? <MiniHeatmap rates={rates} cells={ent.mini[i]!} metric={metric} vsDollars={vsDollars} scale={scale} /> : <div className="h-20 animate-pulse rounded bg-bg" />}
                </>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

// ---- Timings ----------------------------------------------------------------------------------------------------------

function Timings({ heat, goal, ent, workers, factor }: { heat: HeatState | null; goal: GoalState | null; ent: EntriesState | null; workers: number; factor: number }) {
  const s = (t: Timing | undefined | null) => (t && t.ms !== null ? `${t.runs.toLocaleString("en-US")} runs in ${(t.ms / 1000).toFixed(2)} s` : "running…");
  return (
    <p className="text-xs text-muted" data-testid="sens-timings">
      {workers > 0 ? `${workers} worker${workers === 1 ? "" : "s"}` : "main thread"}
      {factor === 2 ? " · Best lot method (2 runs per point)" : ""} · heatmap {heat?.coarseMs != null ? `first pass ${(heat.coarseMs / 1000).toFixed(2)} s, ` : ""}
      {s(heat?.cells_)} · tipping points {s(heat?.tipping_)} · goal solver {s(goal?.timing)} · entry points {s(ent?.timing)} · switch-date line {s(ent?.lineTiming)}
    </p>
  );
}

/** Scenario + growth + raise: the projection inputs the analysis uses (shown in place of the lab link). */
export function ProjectionQuick({
  values: v,
  set,
  idPrefix,
  errors,
}: {
  values: SettingsValues;
  set: <K extends keyof SettingsValues>(key: K, value: SettingsValues[K]) => void;
  idPrefix: string;
  errors: SettingsErrors;
}) {
  const extras = [v.shock ? "a stress test" : "", Object.keys(v.overrides).length ? "typed prices" : ""].filter(Boolean);
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="font-medium">Projected years</p>
      <Segmented
        options={SCENARIOS.map((s) => ({ value: s.key, label: s.key === "cycle" ? "Cycle" : s.label }))}
        value={v.scenario}
        onChange={(k) => set("scenario", k)}
        label="Price scenario"
        cols="grid-cols-2"
      />
      <div className="grid grid-cols-2 gap-3">
        <Field id={`${idPrefix}-cagr`} label="BTC growth %/yr" error={errors.cagr}>
          <TextInput
            id={`${idPrefix}-cagr`}
            value={v.cagr[v.scenario]}
            onChange={(x) => set("cagr", { ...v.cagr, [v.scenario]: x })}
            invalid={!!errors.cagr}
            small
          />
        </Field>
        <Field id={`${idPrefix}-raise`} label="Raise %/yr" error={errors.raise}>
          <TextInput id={`${idPrefix}-raise`} value={v.raise} onChange={(x) => set("raise", x)} invalid={!!errors.raise} small />
        </Field>
      </div>
      {extras.length > 0 && <p className="text-xs text-muted">Your projection lab also has {extras.join(" and ")}: used for “Your lab path” and the heatmap.</p>}
      <p className="text-xs text-muted">Only matters for targets and goals after today.</p>
    </div>
  );
}
