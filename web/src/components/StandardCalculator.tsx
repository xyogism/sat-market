"use client";

/**
 * The Bitcoin Standard calculator's History and Projections views: the form
 * (left / top) and the results (right / below). The income, expenses and pay
 * frequency you type in become a synthetic pay schedule
 * (lib/standard/schedule.ts). What you type stays in this browser: nothing is
 * sent to or stored on the server.
 *
 *   view "history"        real prices only, from the switch date to today: the
 *                         run has no projection at all (so nothing projected
 *                         reaches the charts, tables or the Best lot choice).
 *   view "projections"    the projection lab, the price path and everything
 *                         after today (with the history leading up to it).
 *
 * The server hands over every BTC daily close once (see app/standard/layout.tsx).
 * After that everything runs in the browser: each change to the form is
 * validated immediately (so errors show while typing), and ~200 ms after
 * the last change the engine (lib/standard/) re-runs in a web worker
 * (LabColumn.tsx / useLabRuns.ts), together with any saved scenarios being
 * compared. There is no "Calculate" button.
 *
 * The state (form, settings, saved scenarios) lives in StandardProvider,
 * shared by every view, so switching views keeps what you typed.
 *
 * Estimates mode can start from a typical American (IncomePresets.tsx): a
 * group's real yearly take-home pay from BLS data fills the per-year income,
 * and expenses can be a saving rate. Saved scenarios and share links carry
 * the preset and the saving rate.
 */
import { useCallback, useMemo } from "react";
import { CalculatorForm } from "./CalculatorForm";
import { LAB_DEBOUNCE_MS, LabColumn } from "./LabColumn";
import { useDebounced } from "./StandardForm";
import { type SharedLabState, useStandard } from "./StandardProvider";
import { ProjectionsPointer, StandardSettings } from "./StandardSettings";
import type { CalculatorInputs } from "@/lib/standard/calculator";
import type { JobSource } from "@/lib/standard/labRun";
import { formWithScenarioIncome, type SavedScenario, type ScenarioIncome } from "@/lib/standard/lab";
import type { SeriesMap } from "@/lib/standard/income/presets";
import { DEFAULT_FORM, type FormValues, parseAmount, parseForm } from "@/lib/standard/form";
import type { PriceLookup } from "@/lib/standard/prices";
import { LIMITS, parsePercent, parseSettings, type SettingsValues } from "@/lib/standard/settings";

export type CalculatorView = "history" | "projections";

export function StandardCalculator({ view }: { view: CalculatorView }) {
  const { prices, minDay, maxDay, form, setForm, shared, incomeSeries } = useStandard();
  return (
    <div className="flex flex-col gap-4">
      <EstimatesCalculator
          view={view}
          form={form}
          setForm={setForm}
          prices={prices}
          minDay={minDay}
          maxDay={maxDay}
          shared={shared}
          incomeSeries={incomeSeries}
        />
    </div>
  );
}

/** "Use estimates": the original form + results. */
function EstimatesCalculator({
  view,
  form,
  setForm,
  prices,
  minDay,
  maxDay,
  shared,
  incomeSeries,
}: {
  view: CalculatorView;
  form: FormValues;
  setForm: React.Dispatch<React.SetStateAction<FormValues>>;
  prices: PriceLookup;
  minDay: number;
  maxDay: number;
  shared: SharedLabState;
  incomeSeries: SeriesMap;
}) {
  const { settings, setSettings } = shared;
  const set = <K extends keyof FormValues>(key: K, value: FormValues[K]) => setForm((f) => ({ ...f, [key]: value }));
  const setSetting = <K extends keyof SettingsValues>(key: K, value: SettingsValues[K]) =>
    setSettings((v) => ({ ...v, [key]: value }));
  const raise = parsePercent(settings.raise, ...LIMITS.raise) ?? 0;

  const { errors } = parseForm(form, minDay, maxDay, prices.lastDay);
  const { errors: settingsErrors } = parseSettings(settings);
  const debounced = useDebounced(form, LAB_DEBOUNCE_MS);
  const source = useMemo<JobSource | null>(() => {
    const { inputs } = parseForm(debounced, minDay, maxDay, prices.lastDay);
    return inputs ? { kind: "estimates", inputs } : null;
  }, [debounced, minDay, maxDay, prices]);
  // Saved scenarios with an income preset / saving rate run on their own version of the form.
  const scenarioInputs = useCallback(
    (s: SavedScenario): CalculatorInputs | null | undefined => {
      if (!s.income) return undefined;
      const f = formWithScenarioIncome(debounced, s.income, incomeSeries, prices.lastDay, s.settings.raise);
      return parseForm(f, minDay, maxDay, prices.lastDay).inputs;
    },
    [debounced, incomeSeries, minDay, maxDay, prices],
  );
  const loadIncome = (income: ScenarioIncome | undefined, scenarioRaise: string) =>
    setForm((f) => formWithScenarioIncome(f, income, incomeSeries, prices.lastDay, scenarioRaise));

  return (
    // minmax(0, 1fr) lets the results column shrink below its content's width
    // (the wide year table scrolls inside its own box instead of widening the page).
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[18rem_minmax(0,1fr)]">
      <CalculatorForm
        form={form}
        set={set}
        setForm={setForm}
        errors={errors}
        minDay={minDay}
        maxDay={maxDay}
        prices={prices}
        incomeSeries={incomeSeries}
        raise={raise}
      >
        <StandardSettings
          values={settings}
          set={setSetting}
          errors={settingsErrors}
          idPrefix="est"
          projection={view === "history" ? <ProjectionsPointer /> : undefined}
        />
      </CalculatorForm>

      <LabColumn
        view={view}
        mode="estimates"
        idPrefix="est"
        closes={shared.closes}
        prices={prices}
        source={source}
        inputsInvalid={Object.keys(errors).length > 0}
        noRunMessage="Nothing to simulate for these inputs."
        typing={form !== debounced}
        settings={settings}
        setSettings={setSettings}
        buffer={form.buffer}
        setBuffer={(b) => set("buffer", b)}
        bufferMax={parseAmount(form.capital) ?? 0}
        form={form}
        saved={shared.saved}
        setSaved={shared.setSaved}
        scenarioInputs={scenarioInputs}
        loadIncome={loadIncome}
        onReset={() => {
          shared.resetSettings();
          set("buffer", DEFAULT_FORM.buffer);
        }}
      />
    </div>
  );
}
