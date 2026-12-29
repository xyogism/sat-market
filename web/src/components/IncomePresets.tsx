"use client";

/**
 * The estimates form's income helpers:
 *
 *   PresetPicker   "Start from a typical American": pick a group (median
 *                  household, a 20% income slice, an occupation), apply it,
 *                  and its real yearly take-home pay (BLS) fills the per-year
 *                  income, with the source and years spelled out.
 *   ExpensesField  "Fixed monthly expenses" or "Saving rate" (slider + exact
 *                  number): expenses = take-home x (1 - rate), every year.
 *
 * The math lives in lib/standard/income/presets.ts and schedule.ts.
 */
import { useState } from "react";
import { SliderField } from "./ProjectionLab";
import { Segmented } from "./StandardSettings";
import { Field, MoneyInput } from "./StandardForm";
import { formatUsdWhole } from "@/lib/format";
import { EXPENSE_MODES, type FormErrors, type FormValues, SAVING_RATE_LIMITS } from "@/lib/standard/form";
import {
  DEFAULT_PRESET_ID,
  editedYears,
  INCOME_PRESETS,
  presetById,
  PRESET_GROUPS,
  type PresetPlan,
  type RowKind,
} from "@/lib/standard/income/presets";

const pctText = (pct: number) => `${pct > 0 ? "" : pct < 0 ? "−" : ""}${Math.abs(pct).toLocaleString("en-US", { maximumFractionDigits: 1 })}%`;

/** "2021–2023" / "2024" */
function span(years: number[]): string {
  if (years.length === 0) return "";
  return years.length === 1 ? String(years[0]) : `${years[0]}–${years[years.length - 1]}`;
}

/** The little tag next to a per-year income row filled by a preset. */
export function PresetYearTag({ kind, raisePct }: { kind: RowKind; raisePct: number }) {
  const text = { data: "BLS", estimated: "BLS est.", extended: `+${pctText(raisePct)}/yr`, before: "first data year" }[kind];
  const title = {
    data: "Take-home pay from BLS data for this year",
    estimated: "BLS published no after-tax income this year: estimated from before-tax income and the previous year's tax share",
    extended: "After the newest BLS data: the newest year grown by your raise per year",
    before: "Before the data starts: the first data year's amount",
  }[kind];
  return (
    <span title={title} className={`text-[10px] whitespace-nowrap ${kind === "data" ? "text-btc/80" : "text-muted"}`}>
      {text}
    </span>
  );
}

export function PresetPicker({
  form,
  plan,
  raisePct,
  canApply,
  onApply,
  onClear,
}: {
  form: FormValues;
  /** The applied preset's plan (null = none applied, or it can't be computed). */
  plan: PresetPlan | null;
  raisePct: number;
  /** False while the switch date doesn't parse. */
  canApply: boolean;
  onApply: (presetId: string) => void;
  onClear: () => void;
}) {
  const [pending, setPending] = useState<string | null>(null);
  const choice = pending ?? (form.preset || DEFAULT_PRESET_ID);
  const applied = plan && form.preset ? plan : null;

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-btc/30 bg-btc/5 p-3">
      <label htmlFor="preset" className="text-sm font-medium">
        Start from a typical American
      </label>
      <p className="text-xs text-muted">
        Fills in a group&apos;s real take-home pay for each year (U.S. Bureau of Labor Statistics) and its saving rate.
        Everything stays editable.
      </p>
      {/* Full width, with Apply underneath: the form column is narrow. */}
      <div className="flex flex-col gap-2">
        <select
          id="preset"
          value={choice}
          onChange={(e) => setPending(e.target.value)}
          className="w-full min-w-0 rounded-lg border border-line bg-bg px-2 py-1.5 text-sm focus:ring-2 focus:ring-btc focus:outline-none"
        >
          {PRESET_GROUPS.map((g) => (
            <optgroup key={g.group} label={g.label}>
              {INCOME_PRESETS.filter((p) => p.group === g.group).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <button
          type="button"
          disabled={!canApply}
          onClick={() => {
            onApply(choice);
            setPending(null);
          }}
          className="w-full rounded-lg bg-btc px-3 py-1.5 text-sm font-semibold text-black hover:bg-btc/90 disabled:opacity-50"
        >
          Apply {presetById(choice)?.short ?? "preset"}
        </button>
      </div>
      {applied && <PresetSummary form={form} plan={applied} raisePct={raisePct} onClear={onClear} />}
    </div>
  );
}

function PresetSummary({ form, plan, raisePct, onClear }: { form: FormValues; plan: PresetPlan; raisePct: number; onClear: () => void }) {
  const of = (kind: RowKind) => plan.years.filter((y) => y.kind === kind).map((y) => y.year);
  const [data, estimated, extended, before] = [of("data"), of("estimated"), of("extended"), of("before")];
  const edited = editedYears(form, plan).filter((y) => !extended.includes(y));
  const p = plan.preset;
  const latest = plan.years.find((y) => y.year === plan.lastDataYear);
  return (
    <div className="flex flex-col gap-1.5 border-t border-btc/20 pt-2 text-xs" data-testid="preset-summary">
      <p>
        <span className="font-medium text-white">{p.short}</span>
        {latest && (
          <span className="text-muted">
            {" "}
            · {formatUsdWhole(latest.usd)} take-home in {latest.year}
          </span>
        )}
      </p>
      <p className="text-muted">{p.what}</p>
      <ul className="list-disc pl-4 text-muted">
        {data.length > 0 && <li>{span(data)}: BLS data.</li>}
        {estimated.length > 0 && (
          <li>
            {span(estimated)}: estimated. BLS published before-tax income but no after-tax income that year; we used the
            previous year&apos;s tax share.
          </li>
        )}
        {extended.length > 0 && (
          <li>
            {span(extended)}: no data yet, so the {plan.lastDataYear} figure is grown by your raise ({pctText(raisePct)}/yr).
          </li>
        )}
        {before.length > 0 && <li>{span(before)}: before the data starts ({plan.firstDataYear}), so the {plan.firstDataYear} figure is used.</li>}
        <li>
          {plan.savingRateYears
            ? `Saving rate ${pctText(plan.savingRatePct)}: this group's average for ${span(plan.savingRateYears)} (take-home minus spending).`
            : `Saving rate ${pctText(plan.savingRatePct)}: a default. This survey has no spending data.`}
        </li>
        {p.source === "ce" ? (
          <li>Take-home = after-tax income minus Social Security and retirement contributions. These are averages (means) for the group.</li>
        ) : (
          <li>Take-home = median full-time pay × 52, minus federal income tax (single filer) and 7.65% payroll tax. State and local income tax is NOT taken out (0% to about 5%, depending on the state).</li>
        )}
      </ul>
      {edited.length > 0 && <p className="text-btc">You edited {edited.length === 1 ? `${edited[0]}` : `${edited.length} years`}; your numbers are used.</p>}
      <details>
        <summary className="cursor-pointer text-muted hover:text-white">Sources ({plan.sources.length})</summary>
        <ul className="mt-1 flex flex-col gap-0.5">
          {plan.sources.map((s) => (
            <li key={s.url}>
              <a href={s.url} target="_blank" rel="noreferrer" className="break-all text-btc hover:underline">
                {s.label}
              </a>
            </li>
          ))}
        </ul>
      </details>
      <button type="button" onClick={onClear} className="self-start text-muted hover:text-white">
        Stop using this preset (keep the numbers)
      </button>
    </div>
  );
}

export function ExpensesField({
  form,
  set,
  errors,
  plan,
  monthlyExample,
}: {
  form: FormValues;
  set: <K extends keyof FormValues>(key: K, value: FormValues[K]) => void;
  errors: FormErrors;
  plan: PresetPlan | null;
  /** This year's monthly expenses at the typed saving rate: [year, USD], or null. */
  monthlyExample: [number, number] | null;
}) {
  const rate = form.expenseMode === "rate";
  const groupRate = plan && form.preset ? plan.savingRatePct : null;
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-medium">Expenses</span>
      <Segmented options={EXPENSE_MODES} value={form.expenseMode} onChange={(m) => set("expenseMode", m)} label="How expenses are set" cols="grid-cols-2" />
      {rate ? (
        <SliderField
          id="savingRate"
          label="Saving rate"
          value={form.savingRate}
          onChange={(v) => set("savingRate", v)}
          min={-50}
          max={60}
          step={0.5}
          suffix="%"
          limits={SAVING_RATE_LIMITS}
          error={errors.savingRate}
          hint={
            <>
              Expenses = take-home × (1 − saving rate), every year, so they follow your income (and raise), not inflation.
              {monthlyExample && ` ${monthlyExample[0]}: ${formatUsdWhole(monthlyExample[1])}/month.`}
              {groupRate !== null && Number(form.savingRate) !== groupRate && (
                <>
                  {" "}
                  <button type="button" onClick={() => set("savingRate", String(groupRate))} className="text-btc hover:underline">
                    Use the group&apos;s {pctText(groupRate)}
                  </button>
                  .
                </>
              )}
            </>
          }
        />
      ) : (
        <Field id="expenses" label="Monthly expenses" hint="Paid from your cash buffer first, then by selling BTC." error={errors.expenses}>
          <MoneyInput id="expenses" value={form.expenses} onChange={(v) => set("expenses", v)} invalid={!!errors.expenses} />
        </Field>
      )}
    </div>
  );
}
