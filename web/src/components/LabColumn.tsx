"use client";

/**
 * The calculator's results column: turns the (debounced) inputs
 * and settings into a job for the worker (useLabRuns), then shows the
 * results with any compared saved scenarios.
 *
 * History view: every run (yours and the compared ones) has its projection
 * turned off (historyOnly), so only real prices are simulated. Projections
 * view: the full run plus the projection lab, which stays visible while
 * inputs are invalid, so a bad cell can be fixed.
 */
import { useMemo } from "react";
import { BenchmarkPanel } from "./BenchmarkPanel";
import { compareColors, ProjectionLab } from "./ProjectionLab";
import type { CompareLine } from "./StandardChart";
import { useDebounced } from "./StandardForm";
import { StandardResults } from "./StandardResults";
import { useLabRuns } from "./useLabRuns";
import { SECONDS_PER_DAY } from "@/lib/standard/days";
import type { CalculatorInputs } from "@/lib/standard/calculator";
import { historyOnly, type ModelSettings } from "@/lib/standard/model";
import { parseAmount, type FormValues } from "@/lib/standard/form";
import type { CalculatorMode, SavedScenario, ScenarioIncome } from "@/lib/standard/lab";
import type { JobSource, LabJob } from "@/lib/standard/labRun";
import type { PriceLookup } from "@/lib/standard/prices";
import { parseSettings, type SettingsValues } from "@/lib/standard/settings";
import type { DailyClose } from "@/lib/standard/types";

export const LAB_DEBOUNCE_MS = 200;

export interface LabColumnProps {
  view: "history" | "projections";
  mode: CalculatorMode;
  idPrefix: string;
  closes: DailyClose[];
  prices: PriceLookup;
  /** The personal inputs, already debounced and parsed (null while they don't parse). */
  source: JobSource | null;
  /** Personal inputs that don't parse right now (not debounced). */
  inputsInvalid: boolean;
  /** Shown instead of results when inputs parse but nothing can be simulated. */
  noRunMessage: string;
  /** The typed inputs are ahead of `source` (dims the results). */
  typing: boolean;
  settings: SettingsValues;
  setSettings: React.Dispatch<React.SetStateAction<SettingsValues>>;
  buffer: string;
  setBuffer: (v: string) => void;
  bufferMax: number;
  form?: FormValues;
  saved: SavedScenario[];
  setSaved: (list: SavedScenario[]) => void;
  /**
   * Estimates mode: the inputs a saved scenario runs on when it carries an
   * income preset / saving rate (undefined = the current inputs, null = they don't parse).
   */
  scenarioInputs?: (s: SavedScenario) => CalculatorInputs | null | undefined;
  /** Estimates mode: "Load" also puts a scenario's preset and saving rate in the form. */
  loadIncome?: (income: ScenarioIncome | undefined, raise: string) => void;
  onReset: () => void;
}

export function LabColumn(props: LabColumnProps) {
  const { source, settings, saved, closes, scenarioInputs, view } = props;
  const { errors: settingsErrors } = parseSettings(settings);
  const debouncedSettings = useDebounced(settings, LAB_DEBOUNCE_MS);
  const job = useMemo<LabJob | null>(() => {
    const { settings: parsed } = parseSettings(debouncedSettings);
    if (!source || !parsed) return null;
    const forView = (m: ModelSettings) => (view === "history" ? historyOnly(m) : m);
    const current = forView(parsed);
    const compare: LabJob["compare"] = [];
    for (const s of saved) {
      if (!s.compared) continue;
      const { settings: model } = parseSettings(s.settings);
      const cashBufferUsd = parseAmount(s.buffer);
      const inputs = scenarioInputs?.(s);
      if (!model || cashBufferUsd === null || inputs === null) continue;
      compare.push({ id: s.id, settings: forView(model), cashBufferUsd, ...(inputs ? { inputs } : {}) });
    }
    return { source, current, compare };
  }, [source, debouncedSettings, saved, scenarioInputs, view]);
  const { result, resultJob, pending, error } = useLabRuns(closes, job);
  const colors = compareColors(saved);
  const lines = useMemo<CompareLine[]>(
    () =>
      (result?.compared ?? []).map((c) => ({
        id: c.id,
        name: saved.find((s) => s.id === c.id)?.name ?? "Saved",
        color: colors.get(c.id) ?? "#a78bfa",
        points: c.series.map(([day, usd, price]) => [day * SECONDS_PER_DAY, usd, price] as [number, number, number]),
      })),
    [result, saved], // eslint-disable-line react-hooks/exhaustive-deps -- colors derive from saved
  );

  const run = result?.run ?? null;
  const lab = view === "projections" && (
    <ProjectionLab
      mode={props.mode}
      idPrefix={props.idPrefix}
      settings={settings}
      setSettings={props.setSettings}
      errors={settingsErrors}
      prices={props.prices}
      buffer={props.buffer}
      setBuffer={props.setBuffer}
      bufferError={parseAmount(props.buffer) === null ? "Enter an amount, 0 or more." : undefined}
      bufferMax={props.bufferMax}
      form={props.form}
      saved={saved}
      setSaved={props.setSaved}
      loadIncome={props.loadIncome}
      current={result?.currentRow ?? null}
      compared={result?.compared ?? []}
      taxed={run?.taxed ?? settings.taxMode !== "none"}
      onReset={props.onReset}
    />
  );

  const hasErrors = props.inputsInvalid || Object.keys(settingsErrors).length > 0;
  // The lab must keep its place in the tree (or it remounts and the box being typed in loses focus),
  // so once there are results they stay on screen, dimmed, under a banner while something doesn't parse.
  const stale = hasErrors || !!error || (!!job && !pending && !run);
  const dim = stale || props.typing || settings !== debouncedSettings || pending;
  let message: string | null = null;
  if (hasErrors) message = run ? "Fix the highlighted fields to update the results (showing the last valid ones)." : "Fix the highlighted fields to see your results.";
  else if (error) message = `Couldn't calculate: ${error}`;
  else if (job && !pending && !run) message = props.noRunMessage;
  else if (!run) message = "Calculating…";

  const banner = message && (
    <div className={`rounded-xl border p-4 ${run ? "border-down/50 bg-down/5 text-white" : "border-line bg-card p-6 text-muted"}`} role="status">
      {message}
    </div>
  );
  return (
    <div className={`flex flex-col gap-6 ${dim ? "[&>div>section:not(#lab)]:opacity-60" : ""}`}>
      {banner}
      {run && resultJob ? (
        <StandardResults
          view={view}
          run={run}
          inputs={resultJob.source.inputs}
          source={props.mode}
          lab={lab}
          compare={stale ? [] : lines}
          benchmark={<BenchmarkPanel view={view} run={run} source={resultJob.source} settingsValues={settings} idPrefix={props.idPrefix} />}
        />
      ) : (
        lab
      )}
    </div>
  );
}
