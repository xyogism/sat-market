"use client";

/**
 * The projection lab, under the net worth chart of both calculator modes:
 * every assumption behind the projection in one place, with live results.
 *
 *   - Assumed BTC prices: one editable price per future year-end (typing one
 *     pins that year; the path bends smoothly through it), with a mini chart.
 *   - Sliders (each with an exact number box) for growth, the 4-year cycle,
 *     raise, inflation, expenses, cash buffer, horizon and taxes.
 *   - Stress tests: one click applies a shock as a temporary scenario.
 *   - Saved scenarios (this browser only) compared on the chart and in a table.
 *   - Share link (in the URL hash, never sent to our server) and reset.
 *
 * It only edits settings text; parsing is lib/standard/settings.ts, the
 * price path lib/standard/projection.ts, the rest lib/standard/lab.ts.
 */
import { useMemo, useState } from "react";
import { Segmented } from "./StandardSettings";
import { formatBtcAmount, formatUsdWhole } from "@/lib/format";
import { parseAmount, type FormValues } from "@/lib/standard/form";
import { presetById } from "@/lib/standard/income/presets";
import {
  activeStress,
  addScenario,
  type CalculatorMode,
  deleteScenario,
  encodeShare,
  MAX_COMPARE,
  type ScenarioIncome,
  scenarioIncomeOf,
  renameScenario,
  type SavedScenario,
  SHARE_PARAM,
  STRESS_PRESETS,
  applyStress,
  toggleCompared,
} from "@/lib/standard/lab";
import type { ComparedRun } from "@/lib/standard/labRun";
import { pathSpec } from "@/lib/standard/model";
import type { PriceLookup } from "@/lib/standard/prices";
import {
  assumedPriceRows,
  buildPricePath,
  nextPeakAfter,
  projectionEndDay,
  SCENARIOS,
  type AssumedPriceRow,
} from "@/lib/standard/projection";
import { ymd } from "@/lib/standard/days";
import {
  LIMITS,
  MAX_HORIZON_YEARS,
  parseSettings,
  type SettingsErrors,
  type SettingsValues,
  TAX_MODES,
} from "@/lib/standard/settings";

/** Line colors of compared scenarios, in order (the chart uses the same). */
export const COMPARE_COLORS = ["#a78bfa", "#34d399", "#f472b6", "#2dd4bf"];

/** id -> color for the saved scenarios being compared. */
export function compareColors(saved: SavedScenario[]): Map<string, string> {
  const out = new Map<string, string>();
  saved.filter((s) => s.compared).forEach((s, i) => out.set(s.id, COMPARE_COLORS[i % COMPARE_COLORS.length]));
  return out;
}

export interface LabProps {
  mode: CalculatorMode;
  idPrefix: string;
  settings: SettingsValues;
  setSettings: React.Dispatch<React.SetStateAction<SettingsValues>>;
  errors: SettingsErrors;
  prices: PriceLookup;
  buffer: string;
  setBuffer: (v: string) => void;
  bufferError?: string;
  /** Slider end for the cash buffer (e.g. the starting capital). */
  bufferMax: number;
  /** The estimates form (only for the share link). */
  form?: FormValues;
  saved: SavedScenario[];
  setSaved: (list: SavedScenario[]) => void;
  /** Estimates mode: "Load" also puts the scenario's income preset / saving rate in the form. */
  loadIncome?: (income: ScenarioIncome | undefined, raise: string) => void;
  /** Results from the worker: the current setup and the compared saved scenarios. */
  current: ComparedRun | null;
  compared: ComparedRun[];
  taxed: boolean;
  /** Back to the default assumptions. */
  onReset: () => void;
}

const pct1 = (x: number) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(Math.round(x * 1000) / 10)}%`;
const priceText = (usd: number) => Math.round(usd).toLocaleString("en-US");
const btcText = (btc: number) => (btc < 0 ? "0 (debt)" : formatBtcAmount(btc, 4));

export function ProjectionLab(props: LabProps) {
  const { settings: v, setSettings, errors, idPrefix, mode } = props;
  const set = <K extends keyof SettingsValues>(key: K, value: SettingsValues[K]) => setSettings((s) => ({ ...s, [key]: value }));
  const id = (name: string) => `${idPrefix}-lab-${name}`;
  const projecting = v.horizon.trim() !== "0";
  const stress = activeStress(v);

  return (
    <section id="lab" className="@container scroll-mt-4 rounded-xl border border-btc/40 bg-card p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Projection lab</h2>
          <p className="text-sm text-muted">
            Change any assumption and the results update live. Assumptions, not forecasts. Not financial advice.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ShareButton mode={mode} settings={v} buffer={props.buffer} form={props.form} />
          <button
            type="button"
            onClick={props.onReset}
            className="rounded-lg border border-line px-3 py-1.5 text-sm text-muted hover:bg-line hover:text-white"
          >
            Reset to defaults
          </button>
        </div>
      </div>

      {/* ---- Stress tests ---- */}
      <div className="mt-5">
        <h3 className="text-sm font-medium">Stress tests</h3>
        <p className="text-xs text-muted">One click applies it to the setup below; save it to keep it.</p>
        <div className="mt-2 grid grid-cols-2 gap-2 @xl:grid-cols-4">
          {STRESS_PRESETS.map((s) => (
            <button
              key={s.key}
              type="button"
              title={s.hint}
              onClick={() => setSettings((cur) => applyStress(s.key, cur))}
              className="rounded-lg border border-down/40 bg-down/5 px-2 py-2 text-sm font-medium hover:bg-down/15"
            >
              {s.label}
            </button>
          ))}
        </div>
        {stress.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
            <span className="text-muted">Applied (temporary until saved):</span>
            {v.shock && (
              <Chip label={stress[0]} onRemove={() => set("shock", null)} />
            )}
            {Number(v.expenseChange) !== 0 && Number.isFinite(Number(v.expenseChange)) && (
              <Chip label={stress[stress.length - 1]} onRemove={() => set("expenseChange", "0")} />
            )}
          </div>
        )}
      </div>

      {/* ---- Scenario + assumed prices ---- */}
      <div className="mt-6 grid gap-6 @4xl:grid-cols-2">
        <div className="flex flex-col gap-4">
          <div>
            <h3 className="mb-2 text-sm font-medium">BTC price scenario</h3>
            <Segmented
              options={SCENARIOS.map((s) => ({ value: s.key, label: s.label }))}
              value={v.scenario}
              onChange={(k) => set("scenario", k)}
              label="BTC price scenario"
              cols="grid-cols-2 @lg:grid-cols-4"
            />
          </div>
          {projecting ? (
            <AssumedPrices {...props} />
          ) : (
            <p className="rounded-lg border border-dashed border-line p-4 text-sm text-muted">
              The projection is off. Set &ldquo;Years past today&rdquo; above 0 to see and edit the assumed prices.
            </p>
          )}
        </div>

        {/* ---- Sliders ---- */}
        <div className="flex flex-col gap-4">
          <SliderField
            id={id("horizon")}
            label="Years past today"
            value={v.horizon}
            onChange={(x) => set("horizon", x)}
            min={0}
            max={MAX_HORIZON_YEARS}
            step={1}
            suffix="yr"
            error={errors.horizon}
            hint="0 turns the projection off."
          />
          <SliderField
            id={id("cagr")}
            label={v.scenario === "cycle" ? "BTC trend growth per year" : "BTC growth per year"}
            value={v.cagr[v.scenario]}
            onChange={(x) => set("cagr", { ...v.cagr, [v.scenario]: x })}
            min={-20}
            max={100}
            step={1}
            suffix="%"
            limits={LIMITS.cagr}
            error={errors.cagr}
            hint={`${SCENARIOS.find((s) => s.key === v.scenario)!.label} default: ${
              SCENARIOS.find((s) => s.key === v.scenario)!.defaultCagrPct
            }%. After any typed price, the path grows at this rate.`}
          />
          <CycleFields {...props} set={set} />
          <div className="grid gap-4 @md:grid-cols-2">
            <SliderField id={id("raise")} label="Raise per year" value={v.raise} onChange={(x) => set("raise", x)} min={-5} max={15} step={0.5} suffix="%" limits={LIMITS.raise} error={errors.raise} />
            <SliderField
              id={id("inflation")}
              label="Expense inflation"
              value={v.inflation}
              onChange={(x) => set("inflation", x)}
              min={0}
              max={15}
              step={0.5}
              suffix="%"
              limits={LIMITS.inflation}
              error={errors.inflation}
            />
          </div>
          <SliderField
            id={id("expenses")}
            label="Future expenses change (from today)"
            value={v.expenseChange}
            onChange={(x) => set("expenseChange", x)}
            min={-50}
            max={200}
            step={5}
            suffix="%"
            limits={LIMITS.expenseChange}
            error={errors.expenseChange}
            hint="Every expense after today costs this much more (or less), on top of inflation."
          />
          <SliderField
            id={id("buffer")}
            label="Cash buffer (kept in dollars)"
            value={props.buffer}
            onChange={props.setBuffer}
            min={0}
            max={Math.max(1000, props.bufferMax)}
            step={Math.max(100, Math.round(props.bufferMax / 200 / 100) * 100)}
            prefix="$"
            money
            error={props.bufferError}
          />
          <TaxFields {...props} set={set} id={id} />
        </div>
      </div>

      <SavedScenarios {...props} />

      <p className="mt-6 text-xs text-muted">
        Not financial advice. Every number here is an assumption you can change, not a forecast: BTC&apos;s future
        price is unknown and could be far lower (or higher) than any of these paths. Saved scenarios stay in this
        browser; share links carry your inputs and assumptions in the link itself.
      </p>
    </section>
  );
}

function Chip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <span className="flex items-center gap-1 rounded-full border border-down/50 bg-down/10 py-0.5 pr-1 pl-2.5 text-white">
      {label}
      <button type="button" onClick={onRemove} aria-label={`Remove ${label}`} className="rounded-full px-1.5 text-muted hover:bg-line hover:text-white">
        ×
      </button>
    </span>
  );
}

// ---- Slider + exact number --------------------------------------------------------

export function SliderField({
  id,
  label,
  value,
  onChange,
  min,
  max,
  step,
  prefix,
  suffix,
  money = false,
  limits,
  error,
  hint,
  disabled = false,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  /** Slider range (the number box accepts `limits`, which can be wider). */
  min: number;
  max: number;
  step: number;
  prefix?: string;
  suffix?: string;
  money?: boolean;
  limits?: readonly [number, number];
  error?: string;
  hint?: React.ReactNode;
  disabled?: boolean;
}) {
  const parsed = money ? parseAmount(value) : Number(value.replace(/[%x×,\s]/gi, ""));
  const n = parsed === null || !Number.isFinite(parsed) || value.trim() === "" ? min : parsed;
  return (
    <div className={`flex flex-col gap-1 ${disabled ? "opacity-50" : ""}`}>
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <div className="relative shrink-0">
          {prefix && <span className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-sm text-muted">{prefix}</span>}
          <input
            id={id}
            value={value}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
            inputMode="decimal"
            autoComplete="off"
            aria-invalid={!!error}
            className={`rounded-md border bg-bg py-1 text-right font-mono text-sm focus:ring-2 focus:ring-btc focus:outline-none ${
              money ? "w-28 pl-5" : "w-20 pl-2"
            } ${suffix ? "pr-7" : "pr-2"} ${error ? "border-down" : "border-line"}`}
          />
          {suffix && <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-xs text-muted">{suffix}</span>}
        </div>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={Math.min(max, Math.max(min, n))}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label}
        className="w-full accent-btc"
      />
      {error ? (
        <p className="text-xs text-down">{error}</p>
      ) : (
        (hint || limits) && (
          <p className="text-xs text-muted">
            {hint}
            {limits && ` Type ${limits[0]} to ${limits[1]}.`}
          </p>
        )
      )}
    </div>
  );
}

// ---- Cycle shape ----------------------------------------------------------------

function CycleFields({ settings: v, errors, idPrefix, prices, set }: LabProps & { set: <K extends keyof SettingsValues>(k: K, x: SettingsValues[K]) => void }) {
  const id = (name: string) => `${idPrefix}-lab-${name}`;
  const thisYear = ymd(prices.lastDay).year;
  const { settings: model } = parseSettings({ ...v, nextPeak: "", scenario: "cycle" });
  const autoYear = model ? ymd(nextPeakAfter(prices.lastDay, model.projection.cycle!)).year : thisYear + 3;
  if (v.scenario !== "cycle") {
    return (
      <p className="rounded-lg border border-dashed border-line px-3 py-2 text-xs text-muted">
        The 4-year cycle shape (peak, drawdown, length, next peak) applies to the 4-year cycle scenario.{" "}
        <button type="button" onClick={() => set("scenario", "cycle")} className="text-btc hover:underline">
          Switch to it
        </button>
      </p>
    );
  }
  const auto = v.nextPeak.trim() === "";
  return (
    <fieldset className="flex flex-col gap-4 rounded-lg border border-line p-3">
      <legend className="px-1 text-sm font-medium">4-year cycle shape</legend>
      <div className="grid gap-4 @md:grid-cols-2">
        <SliderField id={id("peak")} label="Peak (× trend)" value={v.cyclePeak} onChange={(x) => set("cyclePeak", x)} min={1} max={4} step={0.05} suffix="×" limits={LIMITS.cyclePeak} error={errors.cyclePeak} />
        <SliderField id={id("drawdown")} label="Drawdown from peak" value={v.cycleDrawdown} onChange={(x) => set("cycleDrawdown", x)} min={0} max={95} step={0.5} suffix="%" limits={LIMITS.cycleDrawdown} error={errors.cycleDrawdown} />
        <SliderField id={id("length")} label="Cycle length" value={v.cycleLength} onChange={(x) => set("cycleLength", x)} min={2} max={8} step={0.25} suffix="yr" limits={LIMITS.cycleLength} error={errors.cycleLength} />
        <SliderField
          id={id("nextPeak")}
          label="Next peak year"
          value={auto ? String(autoYear) : v.nextPeak}
          onChange={(x) => set("nextPeak", x)}
          min={thisYear}
          max={thisYear + 8}
          step={1}
          error={errors.nextPeak}
          disabled={auto}
        />
      </div>
      <label className="-mt-2 flex items-center gap-2 text-xs text-muted">
        <input
          type="checkbox"
          checked={auto}
          onChange={(e) => set("nextPeak", e.target.checked ? "" : String(autoYear))}
          className="accent-btc"
        />
        Next peak from the halving schedule (~17 months after each halving)
      </label>
      <p className="-mt-2 text-xs text-muted">
        Peaks on Sep 13 of the peak year; the trough comes about a quarter of a cycle later. A stylized pattern of past
        halvings; nothing guarantees it repeats.
      </p>
    </fieldset>
  );
}

// ---- Taxes ----------------------------------------------------------------------

function TaxFields({
  settings: v,
  errors,
  set,
  id,
}: LabProps & { set: <K extends keyof SettingsValues>(k: K, x: SettingsValues[K]) => void; id: (n: string) => string }) {
  return (
    <fieldset className="flex flex-col gap-4 rounded-lg border border-line p-3">
      <legend className="px-1 text-sm font-medium">Taxes</legend>
      <Segmented options={TAX_MODES} value={v.taxMode} onChange={(m) => set("taxMode", m)} label="Tax mode" cols="grid-cols-3" />
      {v.taxMode === "brackets" && (
        <div className="grid gap-4 @md:grid-cols-2">
          <SliderField id={id("other")} label="Other taxable income / yr" value={v.otherIncome} onChange={(x) => set("otherIncome", x)} min={0} max={500_000} step={5_000} prefix="$" money error={errors.otherIncome} />
          <SliderField id={id("state")} label="State tax on gains" value={v.stateRate} onChange={(x) => set("stateRate", x)} min={0} max={15} step={0.25} suffix="%" limits={LIMITS.stateRate} error={errors.stateRate} />
        </div>
      )}
      {v.taxMode === "flat" && (
        <div className="grid gap-4 @md:grid-cols-2">
          <SliderField id={id("short")} label="Short-term rate" value={v.flatShort} onChange={(x) => set("flatShort", x)} min={0} max={60} step={1} suffix="%" limits={LIMITS.flatRate} error={errors.flatShort} />
          <SliderField id={id("long")} label="Long-term rate" value={v.flatLong} onChange={(x) => set("flatLong", x)} min={0} max={40} step={1} suffix="%" limits={LIMITS.flatRate} error={errors.flatLong} />
        </div>
      )}
      <p className="-mt-2 text-xs text-muted">Filing status, NIIT and the lot method are under Taxes on the left. Not tax advice.</p>
    </fieldset>
  );
}

// ---- Assumed prices: editable table + mini chart --------------------------------

/** Typed prices that parse (a broken cell doesn't hide the whole table). */
function validOverrides(o: Record<number, string>): Record<number, string> {
  return Object.fromEntries(Object.entries(o).filter(([, t]) => (parseAmount(t) ?? 0) > 0));
}

function AssumedPrices({ settings: v, setSettings, errors, prices, idPrefix }: LabProps) {
  const today = prices.lastDay;
  const todayPrice = prices.closeOn(today);
  const data = useMemo(() => {
    const { settings: model } = parseSettings({ ...v, overrides: validOverrides(v.overrides) });
    if (!model || model.projection.years <= 0) return null;
    const endDay = projectionEndDay(today, model.projection.years);
    const spec = pathSpec(model.projection);
    const rows = assumedPriceRows(spec, today, todayPrice, endDay, prices);
    const path = buildPricePath(spec, today, todayPrice, endDay, prices);
    return { rows, path, endDay };
  }, [v, today, todayPrice, prices]);

  const setOverride = (year: number, text: string | null) =>
    setSettings((s) => {
      const overrides = { ...s.overrides };
      if (text === null) delete overrides[year];
      else overrides[year] = text;
      return { ...s, overrides };
    });
  const overriddenCount = Object.keys(v.overrides).length;

  if (!data) {
    return (
      <p className="rounded-lg border border-dashed border-line p-4 text-sm text-muted">
        Fix the highlighted assumptions to see the assumed prices.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-medium">
          Assumed BTC prices <span className="font-normal text-btc">✎ editable</span>
        </h3>
        {overriddenCount > 0 && (
          <button type="button" onClick={() => setSettings((s) => ({ ...s, overrides: {} }))} className="text-xs text-btc hover:underline">
            Reset all {overriddenCount} typed {overriddenCount === 1 ? "price" : "prices"}
          </button>
        )}
      </div>
      <p className="rounded-md border border-btc/30 bg-btc/5 px-3 py-2 text-xs text-white/80">
        These are assumptions, not forecasts. Click any price to change it.{" "}
        <span className="text-muted">A typed price pins that year; the path bends smoothly (log-linear) between pinned years and keeps the scenario&apos;s growth after the last one.</span>
      </p>
      <PriceMiniChart rows={data.rows} path={data.path} today={today} todayPrice={todayPrice} endDay={data.endDay} prices={prices} />
      <div className="max-h-96 overflow-auto rounded-lg border border-line">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-card text-xs text-muted">
            <tr className="border-b border-line">
              <th className="px-2 py-1.5 text-left font-medium">End of</th>
              <th className="px-2 py-1.5 text-left font-medium">BTC price (USD)</th>
              <th className="px-2 py-1.5 text-right font-medium">Change</th>
              <th className="w-px px-2 py-1.5" />
            </tr>
          </thead>
          <tbody className="font-mono">
            <tr className="border-b border-line/60 text-muted">
              <td className="px-2 py-1.5">Today</td>
              <td className="px-2 py-1.5">${priceText(todayPrice)}</td>
              <td className="px-2 py-1.5 text-right">—</td>
              <td />
            </tr>
            {data.rows.map((r) => (
              <PriceRow
                key={r.year}
                row={r}
                id={`${idPrefix}-lab-price-${r.year}`}
                typed={v.overrides[r.year]}
                error={errors[`override-${r.year}`]}
                isLast={r === data.rows[data.rows.length - 1]}
                onChange={(t) => setOverride(r.year, t)}
              />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function PriceRow({
  row,
  id,
  typed,
  error,
  isLast,
  onChange,
}: {
  row: AssumedPriceRow;
  id: string;
  typed: string | undefined;
  error?: string;
  isLast: boolean;
  onChange: (text: string | null) => void;
}) {
  // While the box has focus, show exactly what's typed; commit every keystroke that's a valid price.
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? typed ?? priceText(row.priceUsd);
  const draftValue = draft === null ? null : parseAmount(draft);
  const invalid = !!error || (draft !== null && draft.trim() !== "" && !(draftValue !== null && draftValue > 0));
  const label = isLast && ymd(row.day).month !== 11 ? `${row.year} (end)` : String(row.year);
  return (
    <tr className={`border-b border-line/60 ${row.overridden ? "bg-btc/10" : ""}`}>
      <td className="px-2 py-1 whitespace-nowrap">{label}</td>
      <td className="px-2 py-1">
        <label className="relative block">
          <span className="sr-only">Assumed BTC price at the end of {row.year}</span>
          <span className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-muted">$</span>
          <input
            id={id}
            value={shown}
            inputMode="decimal"
            autoComplete="off"
            aria-invalid={invalid}
            onFocus={(e) => {
              setDraft(shown);
              e.target.select();
            }}
            onBlur={() => setDraft(null)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") {
                onChange(typed ?? null);
                e.currentTarget.blur();
              }
            }}
            onChange={(e) => {
              const t = e.target.value;
              setDraft(t);
              const n = parseAmount(t);
              if (n !== null && n > 0) onChange(t);
            }}
            className={`w-full min-w-28 cursor-text rounded-md border border-dashed bg-bg py-1 pr-7 pl-5 hover:border-btc focus:border-solid focus:ring-2 focus:ring-btc focus:outline-none ${
              invalid ? "border-down" : row.overridden ? "border-btc text-btc" : "border-line"
            }`}
          />
          <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-xs text-muted" aria-hidden>
            ✎
          </span>
        </label>
        {invalid && <span className="text-xs text-down">{error ?? "Enter a price above $0."}</span>}
      </td>
      <td className={`px-2 py-1 text-right whitespace-nowrap ${row.change >= 0 ? "text-up" : "text-down"}`}>{pct1(row.change)}</td>
      <td className="px-2 py-1 text-right whitespace-nowrap">
        {row.overridden && (
          <button
            type="button"
            onClick={() => onChange(null)}
            title={`Back to the scenario's $${priceText(row.generatedUsd)}`}
            className="rounded px-1.5 py-0.5 font-sans text-xs text-btc hover:bg-line"
          >
            Reset row
          </button>
        )}
      </td>
    </tr>
  );
}

/** Log-scale line: the last two years of real prices, then the assumed path, with a dot per table row. */
function PriceMiniChart({
  rows,
  path,
  today,
  todayPrice,
  endDay,
  prices,
}: {
  rows: AssumedPriceRow[];
  path: (day: number) => number;
  today: number;
  todayPrice: number;
  endDay: number;
  prices: PriceLookup;
}) {
  const W = 600;
  const H = 170;
  const pad = { l: 66, r: 8, t: 10, b: 20 }; // price labels live in the left margin
  const start = Math.max(prices.firstDay, today - 730);
  const step = Math.max(1, Math.round((endDay - start) / 300));
  const hist: [number, number][] = [];
  for (let d = start; d < today; d += step) hist.push([d, prices.closeOn(d)]);
  hist.push([today, todayPrice]);
  const proj: [number, number][] = [];
  for (let d = today; d < endDay; d += step) proj.push([d, path(d)]);
  proj.push([endDay, path(endDay)]);
  const all = [...hist, ...proj].map(([, p]) => p).filter((p) => p > 0);
  const lo = Math.log(Math.min(...all));
  const hi = Math.log(Math.max(...all));
  const span = hi - lo || 1;
  const x = (d: number) => pad.l + ((d - start) / (endDay - start || 1)) * (W - pad.l - pad.r);
  const y = (p: number) => pad.t + (1 - (Math.log(Math.max(p, 1e-9)) - lo) / span) * (H - pad.t - pad.b);
  const line = (pts: [number, number][]) => pts.map(([d, p], i) => `${i ? "L" : "M"}${x(d).toFixed(1)},${y(p).toFixed(1)}`).join("");
  const maxP = Math.exp(hi);
  const minP = Math.exp(lo);
  return (
    <figure className="rounded-lg border border-line bg-bg/40 p-2">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Assumed BTC price path (log scale)">
        <line x1={x(today)} x2={x(today)} y1={pad.t} y2={H - pad.b} stroke="#26262f" />
        <path d={line(hist)} fill="none" stroke="#8b8b98" strokeWidth={1.5} />
        <path d={line(proj)} fill="none" stroke="#f7931a" strokeWidth={2} strokeDasharray="6 4" />
        {rows.map((r) => (
          <circle
            key={r.year}
            cx={x(r.day)}
            cy={y(r.priceUsd)}
            r={r.overridden ? 5 : 3}
            fill={r.overridden ? "#f7931a" : "#0b0b0f"}
            stroke="#f7931a"
            strokeWidth={1.5}
          >
            {/* One string child: React renders a <title> with several children empty on the server. */}
            <title>{`${r.year}: $${priceText(r.priceUsd)}${r.overridden ? " (typed)" : ""}`}</title>
          </circle>
        ))}
        <text x={pad.l - 6} y={pad.t + 8} fontSize={11} fill="#8b8b98" textAnchor="end">
          ${priceText(maxP)}
        </text>
        <text x={pad.l - 6} y={H - pad.b} fontSize={11} fill="#8b8b98" textAnchor="end">
          ${priceText(minP)}
        </text>
        <text x={x(today)} y={H - 6} fontSize={11} fill="#8b8b98" textAnchor="middle">
          today
        </text>
        <text x={W - pad.r} y={H - 6} fontSize={11} fill="#8b8b98" textAnchor="end">
          {ymd(endDay).year}
        </text>
      </svg>
      <figcaption className="mt-1 text-right text-xs text-muted">
        Log scale · grey: real closes · dashed: assumed · filled dots: prices you typed
      </figcaption>
    </figure>
  );
}

// ---- Share link -----------------------------------------------------------------

function ShareButton({ mode, settings, buffer, form }: { mode: CalculatorMode; settings: SettingsValues; buffer: string; form?: FormValues }) {
  const [status, setStatus] = useState<{ url: string; copied: boolean } | null>(null);
  async function share() {
    const code = encodeShare({ mode, settings, buffer, form });
    const hash = `#${SHARE_PARAM}=${code}`;
    window.history.replaceState(null, "", hash);
    const url = window.location.href;
    let copied = false;
    try {
      await navigator.clipboard.writeText(url);
      copied = true;
    } catch {
      // No clipboard (http, permissions): show the link to copy by hand.
    }
    setStatus({ url, copied });
  }
  return (
    <div className="flex max-w-full flex-col items-end gap-1">
      <button type="button" onClick={share} className="rounded-lg bg-btc px-3 py-1.5 text-sm font-semibold text-black hover:bg-btc/90">
        {status?.copied ? "Link copied ✓" : "Copy share link"}
      </button>
      {status && !status.copied && (
        <input
          readOnly
          value={status.url}
          onFocus={(e) => e.target.select()}
          aria-label="Share link"
          className="w-72 max-w-full rounded-md border border-line bg-bg px-2 py-1 font-mono text-xs"
        />
      )}
      {status && (
        <p className="max-w-72 text-right text-[11px] text-muted">
          Your inputs and assumptions, in the link itself (never sent to our server).
        </p>
      )}
    </div>
  );
}

// ---- Saved scenarios + comparison -----------------------------------------------

/** "Median household · save 4.5%" / "fixed expenses" */
function incomeLabel(income: ScenarioIncome): string {
  const preset = income.preset ? presetById(income.preset)?.short : null;
  const expenses = income.expenseMode === "rate" ? `save ${income.savingRate}%` : "fixed expenses";
  return [preset, expenses].filter(Boolean).join(" · ");
}

function SavedScenarios({ form, settings, buffer, saved, setSaved, setSettings, setBuffer, loadIncome, current, compared, taxed }: LabProps) {
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; text: string } | null>(null);
  const colors = compareColors(saved);
  const comparedCount = saved.filter((s) => s.compared).length;
  const suggestion = activeStress(settings).join(", ") || SCENARIOS.find((s) => s.key === settings.scenario)!.label;

  const save = () => {
    const income = form ? scenarioIncomeOf(form) : undefined;
    setSaved(addScenario(saved, { name: name || suggestion, settings, buffer, income }, new Date(), crypto.randomUUID()));
    setName("");
  };
  const rows = [
    ...(current ? [{ id: "current", name: "Current setup", color: "#f7931a", run: current }] : []),
    ...saved
      .filter((s) => s.compared)
      .map((s) => ({ id: s.id, name: s.name, color: colors.get(s.id)!, run: compared.find((c) => c.id === s.id) ?? null })),
  ];

  return (
    <div className="mt-8 border-t border-line pt-5">
      <h3 className="text-sm font-medium">Saved scenarios</h3>
      <p className="text-xs text-muted">
        Saves the assumptions on this page in this browser, plus the income preset and saving rate (not your typed income). Compare up to {MAX_COMPARE} on the
        chart above, each run on your current inputs with its own preset and saving rate.
      </p>
      <form
        className="mt-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={suggestion}
          maxLength={80}
          aria-label="Scenario name"
          className="min-w-0 flex-1 rounded-lg border border-line bg-bg px-3 py-1.5 text-sm focus:ring-2 focus:ring-btc focus:outline-none"
        />
        <button type="submit" className="shrink-0 rounded-lg border border-btc px-3 py-1.5 text-sm font-medium text-btc hover:bg-btc hover:text-black">
          Save current
        </button>
      </form>

      {saved.length > 0 && (
        <ul className="mt-3 flex flex-col divide-y divide-line/60 rounded-lg border border-line">
          {saved.map((s) => {
            const color = colors.get(s.id);
            const full = !s.compared && comparedCount >= MAX_COMPARE;
            return (
              <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm">
                <label className="flex items-center gap-2" title={full ? `At most ${MAX_COMPARE} at once` : "Show on the chart and in the table"}>
                  <input
                    type="checkbox"
                    checked={s.compared}
                    disabled={full}
                    onChange={() => setSaved(toggleCompared(saved, s.id))}
                    className="accent-btc"
                    aria-label={`Compare ${s.name}`}
                  />
                  <span className="size-3 rounded-full border border-line" style={{ background: color ?? "transparent" }} aria-hidden />
                </label>
                {renaming?.id === s.id ? (
                  <form
                    className="flex min-w-0 flex-1 gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      setSaved(renameScenario(saved, s.id, renaming.text));
                      setRenaming(null);
                    }}
                  >
                    <input
                      autoFocus
                      value={renaming.text}
                      maxLength={80}
                      onChange={(e) => setRenaming({ id: s.id, text: e.target.value })}
                      onKeyDown={(e) => e.key === "Escape" && setRenaming(null)}
                      aria-label="New name"
                      className="min-w-0 flex-1 rounded-md border border-line bg-bg px-2 py-0.5 text-sm"
                    />
                    <button type="submit" className="text-xs text-btc hover:underline">
                      OK
                    </button>
                  </form>
                ) : (
                  <span className="flex min-w-0 flex-1 items-baseline gap-2">
                    <span className="truncate">{s.name}</span>
                    {s.income && (
                      <span className="shrink-0 text-[11px] text-muted" title="Income preset and expenses saved with this scenario">
                        {incomeLabel(s.income)}
                      </span>
                    )}
                  </span>
                )}
                <span className="flex gap-3 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setSettings(s.settings);
                      setBuffer(s.buffer);
                      loadIncome?.(s.income, s.settings.raise);
                    }}
                    className="text-btc hover:underline"
                  >
                    Load
                  </button>
                  <button type="button" onClick={() => setRenaming({ id: s.id, text: s.name })} className="text-muted hover:text-white">
                    Rename
                  </button>
                  <button type="button" onClick={() => setSaved(deleteScenario(saved, s.id))} className="text-muted hover:text-down">
                    Delete
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {rows.length > 1 && (
        <div className="mt-4 overflow-x-auto rounded-lg border border-line">
          <table className="w-full text-sm whitespace-nowrap">
            <thead className="text-xs text-muted">
              <tr className="border-b border-line">
                <th className="px-2 py-1.5 text-left font-medium">Scenario</th>
                <th className="px-2 py-1.5 text-right font-medium">End net worth{taxed ? " after tax" : ""}</th>
                <th className="px-2 py-1.5 text-right font-medium">Total taxes</th>
                <th className="px-2 py-1.5 text-right font-medium">BTC at end</th>
                <th className="px-2 py-1.5 text-right font-medium">BTC runs out</th>
                <th className="px-2 py-1.5 text-right font-medium">Lot method</th>
              </tr>
            </thead>
            <tbody className="font-mono">
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-line/60 last:border-0">
                  <td className="px-2 py-1.5 font-sans">
                    <span className="flex items-center gap-2">
                      <span className="size-2.5 shrink-0 rounded-full" style={{ background: r.color }} aria-hidden />
                      <span className="max-w-48 truncate">{r.name}</span>
                    </span>
                  </td>
                  {r.run ? (
                    <>
                      <td className="px-2 py-1.5 text-right">{formatUsdWhole(r.run.endNetWorthUsd)}</td>
                      <td className="px-2 py-1.5 text-right">{formatUsdWhole(r.run.totalTaxesUsd)}</td>
                      <td className="px-2 py-1.5 text-right">{btcText(r.run.btcAtEnd)}</td>
                      <td className={`px-2 py-1.5 text-right ${r.run.btcRanOutYear ? "text-down" : "text-muted"}`}>{r.run.btcRanOutYear ?? "never"}</td>
                      <td className="px-2 py-1.5 text-right">{r.run.method.toUpperCase()}</td>
                    </>
                  ) : (
                    <td colSpan={5} className="px-2 py-1.5 text-right font-sans text-xs text-muted">
                      calculating… (or this scenario&apos;s assumptions don&apos;t parse)
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="border-t border-line px-2 py-1.5 text-xs text-muted">
            At the end of each run, on your current inputs. Total taxes = paid + still owed; negative means a net saving
            (capital losses deducted from other income). &ldquo;Runs out&rdquo;: the year the Bitcoin Standard first had
            to borrow because its BTC was gone.
          </p>
        </div>
      )}
    </div>
  );
}
