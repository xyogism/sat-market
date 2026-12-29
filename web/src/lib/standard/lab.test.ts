/**
 * Projection lab logic: stress presets, share links (round trip, no bank
 * data, hostile input) and saved scenarios in storage.
 * Run with:  npm test
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_FORM } from "./form";
import {
  activeStress,
  addScenario,
  applyStress,
  decodeShare,
  deleteScenario,
  encodeShare,
  loadScenarios,
  MAX_COMPARE,
  MAX_SAVED,
  renameScenario,
  REPEAT_2022,
  type SavedScenario,
  shareFromHash,
  STORAGE_KEY,
  storeScenarios,
  toggleCompared,
} from "./lab";
import { DEFAULT_SETTINGS_VALUES, parseSettings, type SettingsValues } from "./settings";

const custom: SettingsValues = {
  ...DEFAULT_SETTINGS_VALUES,
  scenario: "cycle",
  cagr: { ...DEFAULT_SETTINGS_VALUES.cagr, cycle: "18" },
  cyclePeak: "2.5",
  cycleDrawdown: "75",
  cycleLength: "4.5",
  nextPeak: "2030",
  horizon: "20",
  taxMode: "flat",
  flatShort: "35",
  overrides: { 2027: "150000", 2030: "400,000" },
  shock: { kind: "drop", pct: -80, months: 12 },
  expenseChange: "50",
  lotMethod: "hifo",
};

describe("stress presets", () => {
  it("BTC −80% next year: base scenario, a 12-month drop, typed prices cleared", () => {
    const v = applyStress("crash80", custom);
    expect(v.scenario).toBe("base");
    expect(v.shock).toEqual({ kind: "drop", pct: -80, months: 12 });
    expect(v.overrides).toEqual({});
    expect(v.horizon).toBe("20"); // the rest of the setup is kept
    expect(parseSettings(v).settings?.projection.shock).toEqual({ kind: "drop", pct: -80, months: 12 });
  });

  it("0% for 5 years and repeat 2022 keep the scenario; expenses +50% only touches expenses", () => {
    expect(applyStress("flat5", custom)).toMatchObject({ scenario: "cycle", shock: { kind: "flat", years: 5 }, overrides: {} });
    expect(applyStress("repeat2022", custom).shock).toEqual(REPEAT_2022);
    const e = applyStress("expenses50", { ...DEFAULT_SETTINGS_VALUES, overrides: { 2028: "1" } });
    expect(e).toMatchObject({ expenseChange: "50", shock: null, overrides: { 2028: "1" } });
    expect(parseSettings(e).settings?.projection.expenseFactor).toBe(1.5);
  });

  it("turns the projection on if it was off, and lists what's active", () => {
    expect(applyStress("flat5", { ...DEFAULT_SETTINGS_VALUES, horizon: "0" }).horizon).toBe("10");
    expect(activeStress(DEFAULT_SETTINGS_VALUES)).toEqual([]);
    expect(activeStress(custom)).toEqual(["BTC −80% over 12 months", "Expenses +50%"]);
    expect(activeStress(applyStress("repeat2022", DEFAULT_SETTINGS_VALUES))).toEqual(["Repeat 2022 (Nov 2021 → Dec 2022 path)"]);
  });
});

describe("share links", () => {
  const form = { ...DEFAULT_FORM, income: "120000", switchDate: "2022-03-01", perYear: true, incomeByYear: { 2023: "90000" }, buffer: "25000" };

  it("round-trips everything in estimates mode", () => {
    const text = encodeShare({ mode: "estimates", settings: custom, buffer: "25000", form });
    expect(text).toMatch(/^1\.[A-Za-z0-9_-]+$/);
    expect(decodeShare(text)).toEqual({ mode: "estimates", settings: custom, buffer: "25000", form });
  });

  it("is short for the defaults", () => {
    const text = encodeShare({ mode: "estimates", settings: DEFAULT_SETTINGS_VALUES, buffer: "0", form: DEFAULT_FORM });
    expect(text.length).toBeLessThan(40);
    expect(decodeShare(text)).toEqual({ mode: "estimates", settings: DEFAULT_SETTINGS_VALUES, buffer: "0", form: DEFAULT_FORM });
  });

  it("reads old bank-mode links as estimates, without any personal data", () => {
    const text = `1.${Buffer.from(JSON.stringify({ m: "bank", b: "5000" })).toString("base64url")}`;
    expect(decodeShare(text)).toMatchObject({ mode: "estimates", buffer: "5000" });
  });

  it("reads the hash and survives non-ASCII text", () => {
    const s = { ...custom, otherIncome: "€60 000" };
    const text = encodeShare({ mode: "estimates", settings: s, buffer: "0", form: DEFAULT_FORM });
    expect(shareFromHash(`#lab=${text}`)?.settings.otherIncome).toBe("€60 000");
    expect(shareFromHash("#other=1")).toBeNull();
  });

  it("rejects broken links and drops invalid fields", () => {
    expect(decodeShare("garbage")).toBeNull();
    expect(decodeShare("1.!!!")).toBeNull();
    expect(decodeShare("2.e30")).toBeNull();
    const hostile = Buffer.from(
      JSON.stringify({
        m: "estimates",
        s: {
          scenario: "moon",
          taxMode: 7,
          horizon: "x".repeat(500),
          overrides: { 2027: "100000", abc: "1", 3000: "1", 2028: { evil: true } },
          shock: { kind: "drop", pct: -500, months: 12 },
          cagr: { base: "30", hack: "1" },
          __proto__: { polluted: true },
        },
        f: { switchDate: "<script>", income: "90000", frequency: "daily" },
      }),
    ).toString("base64url");
    const p = decodeShare(`1.${hostile}`)!;
    expect(p.settings.scenario).toBe("base");
    expect(p.settings.taxMode).toBe("brackets");
    expect(p.settings.horizon).toBe("10");
    expect(p.settings.overrides).toEqual({ 2027: "100000" });
    expect(p.settings.shock).toBeNull();
    expect(p.settings.cagr).toEqual({ ...DEFAULT_SETTINGS_VALUES.cagr, base: "30" });
    expect(p.form).toMatchObject({ switchDate: DEFAULT_FORM.switchDate, income: "90000", frequency: "biweekly" });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("saved scenarios", () => {
  const memory = () => {
    const data = new Map<string, string>();
    return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), data };
  };
  const now = new Date("2026-10-08T05:00:00Z");

  it("saves, loads, renames and deletes", () => {
    const store = memory();
    let list = addScenario([], { name: "  Bear   case ", settings: custom, buffer: "5000" }, now, "a");
    list = addScenario(list, { name: "", settings: DEFAULT_SETTINGS_VALUES, buffer: "0" }, now, "b");
    expect(list.map((s) => [s.id, s.name])).toEqual([
      ["b", "Scenario 2"],
      ["a", "Bear case"],
    ]);
    expect(storeScenarios(store, list)).toBe(true);
    const loaded = loadScenarios(store);
    expect(loaded).toEqual(list);
    expect(loaded[1].settings).toEqual(custom);
    expect(renameScenario(loaded, "a", "Crash")[1].name).toBe("Crash");
    expect(renameScenario(loaded, "a", "   ")[1].name).toBe("Bear case");
    expect(deleteScenario(loaded, "a").map((s) => s.id)).toEqual(["b"]);
  });

  it("compares at most 4 at a time", () => {
    let list: SavedScenario[] = [];
    for (let i = 0; i < 6; i++) list = addScenario(list, { name: `S${i}`, settings: DEFAULT_SETTINGS_VALUES, buffer: "0" }, now, `id${i}`);
    expect(list.filter((s) => s.compared).length).toBe(MAX_COMPARE);
    const off = list.find((s) => !s.compared)!;
    expect(toggleCompared(list, off.id)).toBe(list); // refused: already 4
    const on = list.find((s) => s.compared)!;
    const fewer = toggleCompared(list, on.id);
    expect(fewer.filter((s) => s.compared).length).toBe(3);
    expect(toggleCompared(fewer, off.id).find((s) => s.id === off.id)?.compared).toBe(true);
  });

  it("keeps at most 20, and survives corrupt or hostile storage", () => {
    let list: SavedScenario[] = [];
    for (let i = 0; i < 25; i++) list = addScenario(list, { name: `S${i}`, settings: DEFAULT_SETTINGS_VALUES, buffer: "0" }, now, `id${i}`);
    expect(list.length).toBe(MAX_SAVED);
    expect(list[0].name).toBe("S24");
    const store = memory();
    store.data.set(STORAGE_KEY, "{not json");
    expect(loadScenarios(store)).toEqual([]);
    store.data.set(STORAGE_KEY, JSON.stringify([{ id: "x", name: "ok", settings: { scenario: "moon" }, compared: true }, { name: "no id" }, 5]));
    const loaded = loadScenarios(store);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].settings).toEqual(DEFAULT_SETTINGS_VALUES);
    expect(loadScenarios(null)).toEqual([]);
    expect(storeScenarios({ setItem: () => { throw new Error("quota"); } }, list)).toBe(false);
  });
});
