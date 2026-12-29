import { describe, expect, it } from "vitest";
import { addMonthsClamped, dayFromIso, isoFromDay, ymd } from "./days";

describe("ymd (integer civil-from-days)", () => {
  it("matches Date for every day from 1900 to 2200 (and fractional days)", () => {
    const from = dayFromIso("1900-01-01")!;
    const to = dayFromIso("2200-12-31")!;
    for (let day = from; day <= to; day++) {
      const d = new Date(day * 86_400_000);
      const got = ymd(day);
      if (got.year !== d.getUTCFullYear() || got.month !== d.getUTCMonth() || got.date !== d.getUTCDate()) {
        throw new Error(`day ${day}: ${JSON.stringify(got)} vs ${d.toISOString()}`);
      }
    }
    expect(ymd(dayFromIso("2024-02-29")! + 0.7)).toEqual({ year: 2024, month: 1, date: 29 });
    expect(ymd(-1)).toEqual({ year: 1969, month: 11, date: 31 });
  });
  it("round-trips with isoFromDay / dayFromIso", () => {
    for (const iso of ["2000-02-29", "2021-01-01", "2100-03-01", "2016-12-31"]) expect(isoFromDay(dayFromIso(iso)!)).toBe(iso);
    expect(dayFromIso("2021-02-29")).toBeNull();
    expect(isoFromDay(addMonthsClamped(dayFromIso("2024-01-31")!, 1))).toBe("2024-02-29");
  });
});
