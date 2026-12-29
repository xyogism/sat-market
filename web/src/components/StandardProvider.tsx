"use client";

/**
 * The Bitcoin Standard area's state, shared by its views (History,
 * Projections, Sensitivity; see app/standard/layout.tsx): the estimates form,
 * the settings (taxes, lot method, projection), the benchmark inputs and the
 * saved scenarios. It lives in the layout, so moving between the views keeps
 * everything typed in.
 *
 * Privacy: everything typed here stays in this browser. Nothing is sent to or
 * stored on the server; saved scenarios go to this browser's localStorage,
 * and share links carry the inputs in the URL hash (never sent to a server).
 *
 * After the first render (the server can't see localStorage or the hash) it
 * loads the saved scenarios and restores a share link (#lab=..., any view,
 * plus &a=... for the analysis options).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { MIN_WINDOW_DAYS } from "./CalculatorForm";
import { type BenchValues, DEFAULT_BENCH_VALUES } from "@/lib/standard/benchmarkRun";
import type { StockPoint } from "@/lib/standard/benchmark";
import { type AnalysisOptions, analysisFromHash, DEFAULT_ANALYSIS } from "@/lib/standard/analysis";
import { dayFromIso, isoFromDay } from "@/lib/standard/days";
import { DEFAULT_FORM, type FormValues } from "@/lib/standard/form";
import type { SeriesMap } from "@/lib/standard/income/presets";
import { type CalculatorMode, loadScenarios, type SavedScenario, storeScenarios } from "@/lib/standard/lab";
import { createPriceLookup, type PriceLookup } from "@/lib/standard/prices";
import { DEFAULT_SETTINGS_VALUES, type SettingsValues } from "@/lib/standard/settings";
import type { DailyClose } from "@/lib/standard/types";

/** localStorage, or null where it's blocked (some private modes throw on access). */
function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** What the views share: settings, saved scenarios, reset. */
export interface SharedLabState {
  settings: SettingsValues;
  setSettings: React.Dispatch<React.SetStateAction<SettingsValues>>;
  saved: SavedScenario[];
  setSaved: (list: SavedScenario[]) => void;
  /** Default assumptions back, and the share link out of the address bar. */
  resetSettings: () => void;
  closes: DailyClose[];
}

export interface StandardState {
  closes: DailyClose[];
  prices: PriceLookup;
  /** Switch date range of the calculator: the first close to a month before the newest. */
  minDay: number;
  maxDay: number;
  incomeSeries: SeriesMap;
  /** The S&P 500 index, one value per month (the conventional-advice benchmark's stock side). Empty when unavailable. */
  sp500: StockPoint[];
  /** The benchmark panel's inputs (kept while moving between History and Projections). */
  bench: BenchValues;
  setBench: React.Dispatch<React.SetStateAction<BenchValues>>;
  /** Always "estimates": the numbers the visitor types. */
  mode: CalculatorMode;
  form: FormValues;
  setForm: React.Dispatch<React.SetStateAction<FormValues>>;
  shared: SharedLabState;
  /** The Sensitivity view's own options (kept while visiting the other views). */
  analysis: AnalysisOptions;
  setAnalysis: React.Dispatch<React.SetStateAction<AnalysisOptions>>;
}

const StandardContext = createContext<StandardState | null>(null);

export function useStandard(): StandardState {
  const s = useContext(StandardContext);
  if (!s) throw new Error("useStandard() outside <StandardProvider>");
  return s;
}

export function StandardProvider({
  closes,
  incomeSeries,
  sp500,
  children,
}: {
  closes: DailyClose[];
  incomeSeries: SeriesMap;
  sp500: StockPoint[];
  children: React.ReactNode;
}) {
  const prices = useMemo(() => createPriceLookup(closes), [closes]);
  const minDay = prices.firstDay;
  const maxDay = prices.lastDay - MIN_WINDOW_DAYS;
  const mode: CalculatorMode = "estimates";

  const [bench, setBench] = useState<BenchValues>(DEFAULT_BENCH_VALUES);
  const [settings, setSettings] = useState<SettingsValues>(DEFAULT_SETTINGS_VALUES);
  const [saved, setSavedState] = useState<SavedScenario[]>([]);
  const [analysis, setAnalysis] = useState<AnalysisOptions>(DEFAULT_ANALYSIS);
  const setSaved = useCallback((list: SavedScenario[]) => {
    setSavedState(list);
    storeScenarios(browserStorage(), list);
  }, []);
  const resetSettings = useCallback(() => {
    setSettings(DEFAULT_SETTINGS_VALUES);
    if (window.location.hash) window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }, []);
  // Start from the defaults, moving the switch date into range if our BTC history is short.
  const [form, setForm] = useState<FormValues>(() => {
    const day = dayFromIso(DEFAULT_FORM.switchDate)!;
    return { ...DEFAULT_FORM, switchDate: isoFromDay(Math.min(Math.max(day, minDay), maxDay)) };
  });

  useEffect(() => {
    const timer = setTimeout(() => {
      setSavedState(loadScenarios(browserStorage()));
      const { lab: link, options } = analysisFromHash(window.location.hash);
      if (options) setAnalysis(options);
      if (!link) return;
      setSettings(link.settings);
      if (link.form) setForm(link.form);
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  const shared = useMemo<SharedLabState>(
    () => ({ settings, setSettings, saved, setSaved, resetSettings, closes }),
    [settings, saved, setSaved, resetSettings, closes],
  );
  const value = useMemo<StandardState>(
    () => ({ closes, prices, minDay, maxDay, incomeSeries, sp500, bench, setBench, mode, form, setForm, shared, analysis, setAnalysis }),
    [closes, prices, minDay, maxDay, incomeSeries, sp500, bench, mode, form, shared, analysis],
  );
  return <StandardContext.Provider value={value}>{children}</StandardContext.Provider>;
}
