"use client";

/**
 * Settings shared by both calculator modes (left column, under each mode's
 * own inputs): the lot method and capital gains taxes (collapsible, with a
 * summary line), plus a one-line summary of the projection that links to
 * the projection lab (ProjectionLab.tsx), where all of its assumptions live.
 */
import Link from "next/link";
import { Field, MoneyInput, TextInput } from "./StandardForm";
import { activeStress } from "@/lib/standard/lab";
import { formatUsdWhole } from "@/lib/format";
import { parseAmount } from "@/lib/standard/form";
import { SCENARIOS } from "@/lib/standard/projection";
import {
  FILING_STATUSES,
  LOT_METHODS,
  type SettingsErrors,
  type SettingsValues,
  TAX_MODES,
} from "@/lib/standard/settings";

export interface SettingsProps {
  values: SettingsValues;
  set: <K extends keyof SettingsValues>(key: K, value: SettingsValues[K]) => void;
  errors: SettingsErrors;
  /** Prefix for input ids, so both modes can be on one page without clashes. */
  idPrefix: string;
  /** An error in a mode-specific projection input (bank mode: the future month), flagged on the summary. */
  projectionError?: boolean;
  /** Replaces the projection summary and its link to the lab (views without the lab). */
  projection?: React.ReactNode;
}

/** A row of toggle buttons (one choice). */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  cols,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  cols: string;
}) {
  return (
    <div className={`grid ${cols} gap-1 rounded-lg border border-line p-1`} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`rounded-md px-1 py-1.5 text-sm font-medium whitespace-nowrap ${
            value === o.value ? "bg-btc text-black" : "text-muted hover:bg-line hover:text-white"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

const PercentInput = (props: { id: string; value: string; onChange: (v: string) => void; invalid: boolean }) => (
  <div className="relative w-full">
    <TextInput {...props} />
    <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-muted">%</span>
  </div>
);

const TAX_FIELDS = ["otherIncome", "stateRate", "flatShort", "flatLong"] as const;
const PROJECTION_FIELDS = [
  "horizon",
  "cagr",
  "raise",
  "inflation",
  "cyclePeak",
  "cycleDrawdown",
  "cycleLength",
  "nextPeak",
  "expenseChange",
] as const;

function taxSummary(v: SettingsValues): string {
  if (v.taxMode === "none") return "off";
  if (v.taxMode === "flat") return `flat ${v.flatShort}% short / ${v.flatLong}% long term`;
  const status = FILING_STATUSES.find((s) => s.value === v.filingStatus)!.label;
  const income = parseAmount(v.otherIncome);
  return `US federal, ${status.toLowerCase()}, ${income === null ? "?" : formatUsdWhole(income)} other income${
    v.stateRate.trim() && v.stateRate.trim() !== "0" ? `, ${v.stateRate}% state` : ""
  }`;
}

function projectionSummary(v: SettingsValues): string {
  const years = v.horizon.trim();
  if (years === "0") return "off";
  const scenario = SCENARIOS.find((s) => s.key === v.scenario)!;
  const typed = Object.keys(v.overrides).length;
  return [
    `${years} years, ${scenario.label.toLowerCase()} (${v.cagr[v.scenario]}%/yr)`,
    typed ? `${typed} typed ${typed === 1 ? "price" : "prices"}` : "",
    ...activeStress(v),
  ]
    .filter(Boolean)
    .join(", ");
}

export function StandardSettings({ values: v, set, errors, idPrefix, projectionError, projection }: SettingsProps) {
  const id = (name: string) => `${idPrefix}-${name}`;
  const projectionErrors = PROJECTION_FIELDS.some((k) => errors[k]) || Object.keys(errors).some((k) => k.startsWith("override-")) || projectionError;

  return (
    <div className="flex flex-col gap-4 border-t border-line pt-5">
      <Field
        id={id("lot")}
        label="Lot method (which BTC is sold first)"
        hint={
          v.lotMethod === "best"
            ? "Runs FIFO and HIFO and shows whichever ends with more after tax."
            : v.lotMethod === "hifo"
              ? "Highest cost first: smallest gains. Needs specific-identification records."
              : v.lotMethod === "lifo"
                ? "Newest first. Needs specific-identification records."
                : "Oldest first: the IRS default."
        }
      >
        <Segmented options={LOT_METHODS} value={v.lotMethod} onChange={(m) => set("lotMethod", m)} label="Lot method" cols="grid-cols-4" />
      </Field>

      <details className="text-sm">
        <summary className="cursor-pointer text-muted hover:text-white">
          <span className="font-medium text-white">Taxes</span>: {taxSummary(v)}
          {TAX_FIELDS.some((k) => errors[k]) && <span className="text-down"> (check the fields)</span>}
        </summary>
        <div className="mt-3 flex flex-col gap-4">
          <Segmented options={TAX_MODES} value={v.taxMode} onChange={(m) => set("taxMode", m)} label="Tax mode" cols="grid-cols-3" />
          {v.taxMode === "brackets" && (
            <>
              <Field id={id("status")} label="Filing status">
                <select
                  id={id("status")}
                  value={v.filingStatus}
                  onChange={(e) => set("filingStatus", e.target.value as SettingsValues["filingStatus"])}
                  className="w-full rounded-lg border border-line bg-bg px-3 py-2.5 focus:ring-2 focus:ring-btc focus:outline-none"
                >
                  {FILING_STATUSES.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field
                id={id("other")}
                label="Other taxable income (per year)"
                hint="Your wages etc. after deductions (e.g. salary minus the standard deduction). Only used to find the brackets your BTC gains land in; that income's own tax is already out of your take-home pay."
                error={errors.otherIncome}
              >
                <MoneyInput id={id("other")} value={v.otherIncome} onChange={(x) => set("otherIncome", x)} invalid={!!errors.otherIncome} />
              </Field>
              <Field id={id("state")} label="State tax on gains" hint="A flat % of net gains; 0 for no state tax." error={errors.stateRate}>
                <PercentInput id={id("state")} value={v.stateRate} onChange={(x) => set("stateRate", x)} invalid={!!errors.stateRate} />
              </Field>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={v.niit} onChange={(e) => set("niit", e.target.checked)} className="mt-0.5 accent-btc" />
                <span>
                  Net Investment Income Tax (3.8%)
                  <span className="block text-xs text-muted">On gains above $200,000 of income ($250,000 married).</span>
                </span>
              </label>
            </>
          )}
          {v.taxMode === "flat" && (
            <div className="grid grid-cols-2 gap-3">
              <Field id={id("flatShort")} label="Short term" error={errors.flatShort}>
                <PercentInput id={id("flatShort")} value={v.flatShort} onChange={(x) => set("flatShort", x)} invalid={!!errors.flatShort} />
              </Field>
              <Field id={id("flatLong")} label="Long term" error={errors.flatLong}>
                <PercentInput id={id("flatLong")} value={v.flatLong} onChange={(x) => set("flatLong", x)} invalid={!!errors.flatLong} />
              </Field>
            </div>
          )}
          <p className="text-xs text-muted">
            Each year&apos;s tax is paid on April 15 of the next year by selling BTC. Not tax advice.
          </p>
        </div>
      </details>

      {projection ?? (
        <div className="text-sm">
          <p className="text-muted">
            <span className="font-medium text-white">Projection</span>: {projectionSummary(v)}
            {projectionErrors && <span className="text-down"> (check the fields)</span>}
          </p>
          <a href="#lab" className="mt-1 inline-block text-btc hover:underline">
            ✎ Edit prices, growth, cycle, stress tests in the projection lab
          </a>
        </div>
      )}
    </div>
  );
}

/** In the History view, the settings' projection line becomes a pointer to the Projections view. */
export function ProjectionsPointer() {
  return (
    <p className="text-sm text-muted">
      <span className="font-medium text-white">Projection</span>: not in this view (real prices only).{" "}
      <Link href="/standard/projections" className="text-btc hover:underline">
        See Projections →
      </Link>
    </p>
  );
}
