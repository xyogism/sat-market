/**
 * The projection lab's pure logic (no React, tested in lab.test.ts):
 *
 *   - stress presets: one click turns the current setup into a stress test
 *     ("BTC -80% next year", "repeat 2022", ...) that can be saved;
 *   - share links: the assumptions and the form as a compact string in the
 *     URL hash. The hash isn't sent to the server;
 *   - saved scenarios: named setups in this browser's localStorage, up to
 *     MAX_COMPARE of them drawn next to the current one. They also keep the
 *     income preset and the expenses mode / saving rate (ScenarioIncome).
 *
 * Everything read back (link or storage) is validated field by field:
 * unknown or malformed values fall back to the defaults.
 */
import { DEFAULT_FORM, EXPENSE_MODES, type ExpenseMode, FREQUENCIES, type FormValues } from "./form";
import type { Day } from "./days";
import { applyPreset, PRESET_IDS, type SeriesMap } from "./income/presets";
import { SCENARIOS, type ScenarioKey, type Shock } from "./projection";
import { DEFAULT_SETTINGS_VALUES, FILING_STATUSES, LIMITS, LOT_METHODS, parsePercent, type SettingsValues, TAX_MODES } from "./settings";

// ---- Stress presets ------------------------------------------------------------

export type StressKey = "crash80" | "flat5" | "repeat2022" | "expenses50";

export const STRESS_PRESETS: { key: StressKey; label: string; hint: string }[] = [
  { key: "crash80", label: "BTC −80% next year", hint: "A steady fall to −80% over the next 12 months, then the base scenario's growth." },
  { key: "flat5", label: "0% growth for 5 years", hint: "BTC stays at today's price for 5 years, then the scenario resumes." },
  {
    key: "repeat2022",
    label: "Repeat 2022",
    hint: "BTC's real day-by-day path from the Nov 8, 2021 peak to Dec 31, 2022 (−75%), starting today, then the scenario resumes.",
  },
  { key: "expenses50", label: "Expenses +50%", hint: "Every future expense costs 50% more, from today on." },
];

/** The 2021-2022 bear market replayed by "Repeat 2022": the Nov 8, 2021 peak to the end of 2022. */
export const REPEAT_2022: Shock = { kind: "replay", from: "2021-11-08", to: "2022-12-31" };

/**
 * The current setup with a stress test applied. Price shocks replace any
 * other shock and clear typed prices (they'd fight the shock); a projection
 * that's off is turned on (10 years) so the stress has something to act on.
 */
export function applyStress(key: StressKey, v: SettingsValues): SettingsValues {
  const on = { ...v, horizon: v.horizon.trim() === "0" ? "10" : v.horizon };
  switch (key) {
    case "crash80":
      return { ...on, scenario: "base", shock: { kind: "drop", pct: -80, months: 12 }, overrides: {} };
    case "flat5":
      return { ...on, shock: { kind: "flat", years: 5 }, overrides: {} };
    case "repeat2022":
      return { ...on, shock: REPEAT_2022, overrides: {} };
    case "expenses50":
      return { ...on, expenseChange: "50" };
  }
}

/** Plain words for a shock, e.g. "BTC −80% over 12 months". */
export function shockLabel(shock: Shock): string {
  if (shock.kind === "drop") return `BTC ${shock.pct > 0 ? "+" : "−"}${Math.abs(shock.pct)}% over ${shock.months} months`;
  if (shock.kind === "flat") return `BTC flat for ${shock.years} years`;
  return REPEAT_2022.kind === "replay" && shock.from === REPEAT_2022.from && shock.to === REPEAT_2022.to
    ? "Repeat 2022 (Nov 2021 → Dec 2022 path)"
    : `Replay ${shock.from} → ${shock.to}`;
}

/** The active stress tests, as labels (empty = none). */
export function activeStress(v: SettingsValues): string[] {
  const out: string[] = [];
  if (v.shock) out.push(shockLabel(v.shock));
  const exp = Number(v.expenseChange);
  if (Number.isFinite(exp) && exp !== 0) out.push(`Expenses ${exp > 0 ? "+" : "−"}${Math.abs(exp)}%`);
  return out;
}

// ---- Validation of settings read back from a link or storage ---------------------

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const shortText = (x: unknown, max = 32): x is string => typeof x === "string" && x.length <= max;
const oneOf = <T extends string>(x: unknown, values: readonly T[]): x is T => typeof x === "string" && values.includes(x as T);
const ISO = /^\d{4}-\d{2}-\d{2}$/;

const TEXT_SETTINGS = [
  "otherIncome",
  "stateRate",
  "flatShort",
  "flatLong",
  "horizon",
  "raise",
  "inflation",
  "cyclePeak",
  "cycleDrawdown",
  "cycleLength",
  "nextPeak",
  "expenseChange",
] as const satisfies readonly (keyof SettingsValues)[];

function sanitizeShock(x: unknown): Shock | null {
  if (!isObj(x)) return null;
  const num = (v: unknown, min: number, max: number) => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
  if (x.kind === "drop" && num(x.pct, -99, 1000) && num(x.months, 1, 120)) return { kind: "drop", pct: x.pct as number, months: x.months as number };
  if (x.kind === "flat" && num(x.years, 0.1, 30)) return { kind: "flat", years: x.years as number };
  if (x.kind === "replay" && typeof x.from === "string" && typeof x.to === "string" && ISO.test(x.from) && ISO.test(x.to) && x.from < x.to) {
    return { kind: "replay", from: x.from, to: x.to };
  }
  return null;
}

function sanitizeYearMap(x: unknown): Record<number, string> {
  const out: Record<number, string> = {};
  if (!isObj(x)) return out;
  for (const [k, v] of Object.entries(x)) {
    const year = Number(k);
    if (Number.isInteger(year) && year >= 1900 && year <= 2200 && shortText(v, 20)) out[year] = v;
  }
  return out;
}

/** Settings from untrusted JSON: every valid field is kept, the rest are defaults. */
export function sanitizeSettings(x: unknown): SettingsValues {
  const v: SettingsValues = { ...DEFAULT_SETTINGS_VALUES, cagr: { ...DEFAULT_SETTINGS_VALUES.cagr }, overrides: {} };
  if (!isObj(x)) return v;
  for (const key of TEXT_SETTINGS) if (shortText(x[key])) v[key] = x[key];
  if (oneOf(x.taxMode, TAX_MODES.map((m) => m.value))) v.taxMode = x.taxMode;
  if (oneOf(x.filingStatus, FILING_STATUSES.map((m) => m.value))) v.filingStatus = x.filingStatus;
  if (oneOf(x.lotMethod, LOT_METHODS.map((m) => m.value))) v.lotMethod = x.lotMethod;
  if (oneOf(x.scenario, SCENARIOS.map((m) => m.key))) v.scenario = x.scenario;
  if (typeof x.niit === "boolean") v.niit = x.niit;
  if (isObj(x.cagr)) for (const s of SCENARIOS) if (shortText(x.cagr[s.key])) v.cagr[s.key as ScenarioKey] = x.cagr[s.key] as string;
  v.overrides = sanitizeYearMap(x.overrides);
  v.shock = sanitizeShock(x.shock);
  return v;
}

const FORM_TEXT = ["income", "expenses", "capital", "buffer", "btc", "costBasis", "savingRate"] as const satisfies readonly (keyof FormValues)[];

/** Estimates-form values from untrusted JSON (same rules). */
export function sanitizeForm(x: unknown): FormValues {
  const f: FormValues = { ...DEFAULT_FORM, incomeByYear: {} };
  if (!isObj(x)) return f;
  for (const key of FORM_TEXT) if (shortText(x[key])) f[key] = x[key];
  if (typeof x.switchDate === "string" && ISO.test(x.switchDate)) f.switchDate = x.switchDate;
  if (typeof x.perYear === "boolean") f.perYear = x.perYear;
  if (oneOf(x.frequency, FREQUENCIES.map((o) => o.value))) f.frequency = x.frequency;
  if (oneOf(x.expenseMode, EXPENSE_MODES.map((o) => o.value))) f.expenseMode = x.expenseMode;
  if (oneOf(x.preset, PRESET_IDS)) f.preset = x.preset;
  f.incomeByYear = sanitizeYearMap(x.incomeByYear);
  return f;
}

/** The income side of a saved scenario (estimates mode): which preset, which expenses mode, which saving rate. */
export interface ScenarioIncome {
  /** "" = no preset (the scenario runs on your typed income). */
  preset: string;
  expenseMode: ExpenseMode;
  savingRate: string;
}

export const scenarioIncomeOf = (f: FormValues): ScenarioIncome => ({ preset: f.preset, expenseMode: f.expenseMode, savingRate: f.savingRate });

/**
 * The form a saved scenario runs on (and "Load" puts on screen): the current
 * form with the scenario's preset applied (unless it's already the one
 * applied, so your edits to its years stay), then its expenses mode and
 * saving rate. `raise` is the scenario's raise setting (it extends the
 * preset past its newest data year). No income part: the form unchanged.
 */
export function formWithScenarioIncome(
  form: FormValues,
  income: ScenarioIncome | undefined,
  series: SeriesMap,
  lastDay: Day,
  raise: string,
): FormValues {
  if (!income) return form;
  const r = parsePercent(raise, ...LIMITS.raise) ?? 0;
  const base = income.preset && income.preset !== form.preset ? applyPreset(form, income.preset, series, lastDay, r) : form;
  return { ...base, expenseMode: income.expenseMode, savingRate: income.savingRate };
}

/** ScenarioIncome from untrusted JSON, or undefined (older scenarios have none). */
export function sanitizeScenarioIncome(x: unknown): ScenarioIncome | undefined {
  if (!isObj(x)) return undefined;
  return {
    preset: oneOf(x.preset, PRESET_IDS) ? x.preset : "",
    expenseMode: oneOf(x.expenseMode, EXPENSE_MODES.map((o) => o.value)) ? x.expenseMode : DEFAULT_FORM.expenseMode,
    savingRate: shortText(x.savingRate) ? x.savingRate : DEFAULT_FORM.savingRate,
  };
}

// ---- Share links -----------------------------------------------------------------

/** The calculator has one mode: the numbers the visitor types (kept in the browser). Old "bank" links read as estimates. */
export type CalculatorMode = "estimates";

/** What a share link carries. */
export interface SharePayload {
  mode: CalculatorMode;
  /** Taxes, lot method, projection, price overrides, stress tests. */
  settings: SettingsValues;
  /** Cash buffer as typed (an assumption: how much cash to keep). */
  buffer: string;
  /** The estimates form. */
  form?: FormValues;
}

/** Keys whose value differs from the default (keeps links short). */
function diff<T extends object>(value: T, defaults: T): Partial<T> {
  const out: Partial<T> = {};
  for (const key of Object.keys(value) as (keyof T)[]) {
    if (JSON.stringify(value[key]) !== JSON.stringify(defaults[key])) out[key] = value[key];
  }
  return out;
}

export const toBase64Url = (text: string) => {
  let bin = "";
  for (const byte of new TextEncoder().encode(text)) bin += String.fromCharCode(byte);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
export const fromBase64Url = (b64: string) => {
  const bin = atob(b64.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
};

export const SHARE_PARAM = "lab";

/** The payload as a URL-safe string ("1." + base64url JSON of the non-default fields). */
export function encodeShare(p: SharePayload): string {
  const compact: Record<string, unknown> = { m: p.mode };
  const s = diff(p.settings, DEFAULT_SETTINGS_VALUES);
  if (Object.keys(s).length) compact.s = s;
  if (p.buffer !== DEFAULT_FORM.buffer) compact.b = p.buffer;
  if (p.form) {
    const rest = diff(p.form, DEFAULT_FORM);
    delete rest.buffer; // carried as `b`, in both modes
    if (Object.keys(rest).length) compact.f = rest;
  }
  return `1.${toBase64Url(JSON.stringify(compact))}`;
}

/** Back from encodeShare (or null for a broken / unknown link). */
export function decodeShare(text: string): SharePayload | null {
  const m = /^1\.([A-Za-z0-9_-]{1,16000})$/.exec(text.trim());
  if (!m) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(fromBase64Url(m[1]));
  } catch {
    return null;
  }
  if (!isObj(raw)) return null;
  const mode: CalculatorMode = "estimates";
  const buffer = shortText(raw.b) ? raw.b : DEFAULT_FORM.buffer;
  const payload: SharePayload = { mode, settings: sanitizeSettings(raw.s), buffer };
  payload.form = { ...sanitizeForm(raw.f), buffer };
  return payload;
}

/** "#lab=1.xxxx" -> the payload, from a location hash. */
export function shareFromHash(hash: string): SharePayload | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const value = params.get(SHARE_PARAM);
  return value ? decodeShare(value) : null;
}

// ---- Saved scenarios (localStorage) -----------------------------------------------

export const STORAGE_KEY = "satmarket.lab.scenarios.v1";
export const MAX_SAVED = 20;
export const MAX_COMPARE = 4;

/**
 * A named set of assumptions. Personal inputs (typed income, capital, bank
 * data) are not saved; an income PRESET (public BLS data) and the saving
 * rate are, in estimates mode.
 */
export interface SavedScenario {
  id: string;
  name: string;
  /** ISO time */
  savedAt: string;
  settings: SettingsValues;
  buffer: string;
  /** Estimates mode: preset + expenses mode + saving rate. Absent = runs on the current income and expenses. */
  income?: ScenarioIncome;
  /** Drawn on the chart and in the comparison table. */
  compared: boolean;
}

type ReadStorage = Pick<Storage, "getItem">;
type WriteStorage = Pick<Storage, "setItem">;

export function loadScenarios(storage: ReadStorage | null): SavedScenario[] {
  let raw: unknown;
  try {
    raw = JSON.parse(storage?.getItem(STORAGE_KEY) ?? "[]");
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const out: SavedScenario[] = [];
  for (const x of raw) {
    if (!isObj(x) || !shortText(x.id, 64) || !shortText(x.name, 80)) continue;
    out.push({
      id: x.id,
      name: x.name,
      savedAt: shortText(x.savedAt, 40) ? x.savedAt : "",
      settings: sanitizeSettings(x.settings),
      buffer: shortText(x.buffer) ? x.buffer : DEFAULT_FORM.buffer,
      ...(sanitizeScenarioIncome(x.income) ? { income: sanitizeScenarioIncome(x.income) } : {}),
      compared: x.compared === true && out.filter((s) => s.compared).length < MAX_COMPARE,
    });
    if (out.length >= MAX_SAVED) break;
  }
  return out;
}

/** Write the list; false if the browser refused (private mode, quota). */
export function storeScenarios(storage: WriteStorage | null, list: SavedScenario[]): boolean {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(list));
    return !!storage;
  } catch {
    return false;
  }
}

export const cleanName = (name: string, fallback: string) => name.trim().replace(/\s+/g, " ").slice(0, 80) || fallback;

/** Add a scenario (newest first, compared right away if there's room). Oldest are dropped past MAX_SAVED. */
export function addScenario(
  list: SavedScenario[],
  s: { name: string; settings: SettingsValues; buffer: string; income?: ScenarioIncome },
  now: Date,
  id: string,
): SavedScenario[] {
  const compared = list.filter((x) => x.compared).length < MAX_COMPARE;
  const item: SavedScenario = {
    id,
    name: cleanName(s.name, `Scenario ${list.length + 1}`),
    savedAt: now.toISOString(),
    settings: s.settings,
    buffer: s.buffer,
    ...(s.income ? { income: s.income } : {}),
    compared,
  };
  return [item, ...list].slice(0, MAX_SAVED);
}

export const renameScenario = (list: SavedScenario[], id: string, name: string) =>
  list.map((s) => (s.id === id ? { ...s, name: cleanName(name, s.name) } : s));

export const deleteScenario = (list: SavedScenario[], id: string) => list.filter((s) => s.id !== id);

/** Toggle "compare"; turning one on is refused (unchanged list) when MAX_COMPARE are already on. */
export function toggleCompared(list: SavedScenario[], id: string): SavedScenario[] {
  const target = list.find((s) => s.id === id);
  if (!target) return list;
  if (!target.compared && list.filter((s) => s.compared).length >= MAX_COMPARE) return list;
  return list.map((s) => (s.id === id ? { ...s, compared: !s.compared } : s));
}
