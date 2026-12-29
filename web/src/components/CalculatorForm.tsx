"use client";

/**
 * The estimates form of the Bitcoin Standard calculator: income (with the
 * "typical American" presets and an optional per-year list), expenses or a
 * saving rate, pay frequency, capital, buffer, starting BTC and the switch
 * date. Shared by every view that runs on the typed-in setup (the calculator
 * and the analysis); the settings go underneath as children.
 */
import { ExpensesField, PresetPicker, PresetYearTag } from "./IncomePresets";
import { BufferHint, Field, MoneyInput, TextInput } from "./StandardForm";
import { formatDate, formatUsd } from "@/lib/format";
import { dayFromIso, isoFromDay, ymd } from "@/lib/standard/days";
import { applyPreset, planPreset, type PresetPlan, type SeriesMap } from "@/lib/standard/income/presets";
import { savingRateExpense } from "@/lib/standard/schedule";
import { FREQUENCIES, type FormErrors, type FormValues, incomeYears, parseAmount, parseSavingRate } from "@/lib/standard/form";
import type { PriceLookup } from "@/lib/standard/prices";

/** The switch date must be at least this many days before the newest price, so there's something to show. */
export const MIN_WINDOW_DAYS = 30;

// ---- The form ------------------------------------------------------------------

export interface FormProps {
  form: FormValues;
  set: <K extends keyof FormValues>(key: K, value: FormValues[K]) => void;
  setForm: React.Dispatch<React.SetStateAction<FormValues>>;
  errors: FormErrors;
  minDay: number;
  maxDay: number;
  prices: PriceLookup;
  incomeSeries: SeriesMap;
  /** The projection's raise, as a fraction (extends a preset past its newest data year). */
  raise: number;
  /** The shared settings, shown under the form. */
  children?: React.ReactNode;
}

export function CalculatorForm({ form, set, setForm, errors, minDay, maxDay, prices, incomeSeries, raise, children }: FormProps) {
  const switchDay = dayFromIso(form.switchDate);
  const switchInRange = switchDay !== null && switchDay >= minDay && switchDay <= maxDay;
  const switchPrice = switchInRange ? prices.closeOn(switchDay) : null;
  const years = switchInRange ? incomeYears(switchDay, prices.lastDay) : [];
  // Cheap (a few dozen numbers): recomputed on every render.
  const plan: PresetPlan | null =
    form.preset && switchInRange ? planPreset(form.preset, incomeSeries, switchDay, prices.lastDay, raise) : null;
  const planKind = new Map(plan?.years.map((y) => [y.year, y]) ?? []);
  // This year's monthly expenses at the typed saving rate (shown under the slider).
  const thisYear = ymd(prices.lastDay).year;
  const rateNow = parseSavingRate(form.savingRate);
  const incomeNow = parseAmount(form.perYear ? (form.incomeByYear[thisYear] ?? form.income) : form.income);
  const monthlyExample: [number, number] | null =
    rateNow !== null && incomeNow !== null ? [thisYear, savingRateExpense(incomeNow, rateNow)] : null;

  return (
    <form
      className="flex flex-col gap-5 rounded-xl border border-line bg-card p-4 sm:p-5"
      onSubmit={(e) => e.preventDefault()} // results update live; Enter shouldn't reload the page
    >
      <PresetPicker
        form={form}
        plan={plan}
        raisePct={Math.round(raise * 1000) / 10}
        canApply={switchInRange}
        onApply={(id) => setForm((f) => applyPreset(f, id, incomeSeries, prices.lastDay, raise))}
        onClear={() => set("preset", "")}
      />

      <Field
        id="income"
        label="Yearly take-home income"
        hint="After tax: what actually lands in your account. Each paycheck is converted to BTC."
        error={errors.income}
      >
        <MoneyInput id="income" value={form.income} onChange={(v) => set("income", v)} invalid={!!errors.income} />
      </Field>

      {/* Optional: a different income for each calendar year. */}
      <div className="-mt-2">
        <button
          type="button"
          onClick={() => set("perYear", !form.perYear)}
          aria-expanded={form.perYear}
          className="text-sm text-btc hover:underline"
        >
          {form.perYear ? "▾" : "▸"} My income changed year by year
        </button>
        {form.perYear && (
          <div className="mt-3 flex flex-col gap-2 rounded-lg border border-line p-3">
            <p className="text-xs text-muted">
              Take-home income per calendar year. Unchanged rows follow the amount above; partial years only pay the
              paydays inside them.
            </p>
            {years.map((year) => {
              const key = `year-${year}` as const;
              const value = form.incomeByYear[year] ?? form.income;
              const fromPreset = planKind.get(year);
              return (
                <div key={year} className="flex items-center gap-3">
                  <label htmlFor={key} className="w-12 font-mono text-sm text-muted">
                    {year}
                  </label>
                  <MoneyInput
                    id={key}
                    value={value}
                    onChange={(v) => set("incomeByYear", { ...form.incomeByYear, [year]: v })}
                    invalid={!!errors[key]}
                    small
                  />
                  {fromPreset && (
                    <span className="w-16 shrink-0">
                      {value === String(fromPreset.usd) ? (
                        <PresetYearTag kind={fromPreset.kind} raisePct={Math.round(raise * 1000) / 10} />
                      ) : (
                        <span className="text-[10px] text-muted">edited</span>
                      )}
                    </span>
                  )}
                </div>
              );
            })}
            {Object.keys(form.incomeByYear).length > 0 && (
              <button
                type="button"
                onClick={() => set("incomeByYear", {})}
                className="self-start text-xs text-muted hover:text-white"
              >
                Reset all years to the amount above
              </button>
            )}
          </div>
        )}
      </div>

      <ExpensesField form={form} set={set} errors={errors} plan={plan} monthlyExample={monthlyExample} />

      <Field id="frequency" label="Pay frequency">
        <div className="grid grid-cols-3 gap-1 rounded-lg border border-line p-1" role="radiogroup" aria-label="Pay frequency">
          {FREQUENCIES.map((f) => (
            <button
              key={f.value}
              type="button"
              role="radio"
              aria-checked={form.frequency === f.value}
              onClick={() => set("frequency", f.value)}
              className={`rounded-md px-1 py-1.5 text-sm font-medium whitespace-nowrap ${
                form.frequency === f.value ? "bg-btc text-black" : "text-muted hover:bg-line hover:text-white"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </Field>

      <Field
        id="capital"
        label="Starting capital"
        hint="Cash on hand at the switch. Everything above your cash buffer is converted to BTC at that day's close."
        error={errors.capital}
      >
        <MoneyInput id="capital" value={form.capital} onChange={(v) => set("capital", v)} invalid={!!errors.capital} />
      </Field>

      <Field id="buffer" label="Cash buffer (USD)" hint={<BufferHint />} error={errors.buffer}>
        <MoneyInput id="buffer" value={form.buffer} onChange={(v) => set("buffer", v)} invalid={!!errors.buffer} />
      </Field>

      <Field id="btc" label="Starting BTC holdings" hint="Bitcoin you already own (kept in both scenarios)." error={errors.btc}>
        <TextInput id="btc" prefix="₿" value={form.btc} onChange={(v) => set("btc", v)} invalid={!!errors.btc} />
      </Field>

      <details className="-mt-2 text-sm">
        <summary className="cursor-pointer text-muted hover:text-white">Advanced: cost basis of starting BTC</summary>
        <div className="mt-3">
          <Field
            id="costBasis"
            label="Cost basis ($ per BTC)"
            hint={
              switchPrice !== null
                ? `Leave empty to use BTC's close on the switch date (${formatUsd(switchPrice)}).`
                : "Leave empty to use BTC's close on the switch date."
            }
            error={errors.costBasis}
          >
            <MoneyInput
              id="costBasis"
              value={form.costBasis}
              onChange={(v) => set("costBasis", v)}
              invalid={!!errors.costBasis}
              placeholder={switchPrice !== null ? String(Math.round(switchPrice)) : ""}
            />
          </Field>
        </div>
      </details>

      <Field
        id="switchDate"
        label="Date of switch"
        hint={`Between ${formatDate(isoFromDay(minDay))} and ${formatDate(isoFromDay(maxDay))} (the BTC history we have).`}
        error={errors.switchDate}
      >
        <input
          id="switchDate"
          type="date"
          min={isoFromDay(minDay)}
          max={isoFromDay(maxDay)}
          value={form.switchDate}
          onChange={(e) => set("switchDate", e.target.value)}
          className={`w-full rounded-lg border bg-bg px-3 py-2.5 font-mono focus:ring-2 focus:ring-btc focus:outline-none ${
            errors.switchDate ? "border-down" : "border-line"
          }`}
        />
      </Field>

      {children}
    </form>
  );
}
