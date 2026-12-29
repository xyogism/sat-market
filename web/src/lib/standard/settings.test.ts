import { describe, expect, it } from "vitest";
import { DEFAULT_MODEL_SETTINGS } from "./model";
import { DEFAULT_SETTINGS_VALUES, parsePercent, parseSettings } from "./settings";

describe("settings form", () => {
  it("parses the defaults into the model's defaults", () => {
    expect(parseSettings(DEFAULT_SETTINGS_VALUES).settings).toEqual(DEFAULT_MODEL_SETTINGS);
  });

  it("parses percentages and rejects out-of-range values", () => {
    expect(parsePercent("5%", 0, 20)).toBe(0.05);
    expect(parsePercent("-2.5", -5, 5)).toBe(-0.025);
    expect(parsePercent("21", 0, 20)).toBeNull();
    const bad = parseSettings({ ...DEFAULT_SETTINGS_VALUES, horizon: "31", stateRate: "abc" });
    expect(bad.settings).toBeNull();
    expect(Object.keys(bad.errors).sort()).toEqual(["horizon", "stateRate"]);
  });

  it("turns taxes off, and uses the chosen scenario's growth rate", () => {
    const s = parseSettings({ ...DEFAULT_SETTINGS_VALUES, taxMode: "none", horizon: "0", scenario: "optimistic" }).settings!;
    expect(s.tax).toBeNull();
    expect(s.projection).toMatchObject({ years: 0, scenario: "optimistic", cagr: 0.4 });
  });
});
