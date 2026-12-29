"use client";

/**
 * The Sensitivity view (/standard/analysis): the estimates form
 * (left / top, the same inputs as History and Projections, from
 * StandardProvider) with the sensitivity analysis next to it
 * (SensitivityAnalysis.tsx). The analysis keeps the setup and its options in
 * the URL hash (#lab=...&a=...), so the page can be shared or reloaded as it
 * is; nothing is stored anywhere.
 */
import { CalculatorForm } from "./CalculatorForm";
import { ProjectionQuick, SensitivityAnalysis } from "./SensitivityAnalysis";
import { useStandard } from "./StandardProvider";
import { StandardSettings } from "./StandardSettings";
import { type FormValues, parseForm } from "@/lib/standard/form";
import { LIMITS, parsePercent, parseSettings, type SettingsValues } from "@/lib/standard/settings";

export function StandardAnalysis() {
  const { closes, prices, minDay, maxDay, form, setForm, shared, incomeSeries, analysis, setAnalysis } = useStandard();
  const { settings, setSettings } = shared;
  const set = <K extends keyof FormValues>(key: K, value: FormValues[K]) => setForm((f) => ({ ...f, [key]: value }));
  const setSetting = <K extends keyof SettingsValues>(key: K, value: SettingsValues[K]) => setSettings((v) => ({ ...v, [key]: value }));
  const { errors } = parseForm(form, minDay, maxDay, prices.lastDay);
  const { errors: settingsErrors } = parseSettings(settings);
  const raise = parsePercent(settings.raise, ...LIMITS.raise) ?? 0;

  return (
    <div className="flex flex-col gap-4">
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
            idPrefix="sens"
            projection={<ProjectionQuick values={settings} set={setSetting} idPrefix="sens" errors={settingsErrors} />}
          />
        </CalculatorForm>
        <SensitivityAnalysis
          closes={closes}
          prices={prices}
          incomeSeries={incomeSeries}
          form={form}
          setForm={setForm}
          settings={settings}
          maxSwitchDay={maxDay}
          options={analysis}
          setOptions={setAnalysis}
        />
      </div>
    </div>
  );
}
