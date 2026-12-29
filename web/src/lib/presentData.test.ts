import { describe, expect, it, vi } from "vitest";
import { dayFromYmd as dayFrom0, isoFromDay } from "./standard/days";

/** dayFromYmd with a 1-based month (the engine's is 0-based). */
const dayFromYmd = (y: number, m: number, d: number) => dayFrom0(y, m - 1, d);

vi.mock("server-only", () => ({}));
const { buildDca } = await import("./presentData");

// Synthetic prices: bitcoin from 2015-07-20 to 2026-09-30 (+1%/month steps), S&P 500 monthly from 2015-07.
const first = dayFromYmd(2015, 7, 20);
const last = dayFromYmd(2026, 9, 30);
const closes: [number, number][] = [];
for (let d = first; d <= last; d++) closes.push([d, 300 * 1.0003 ** (d - first)]);
const stock: [number, number][] = [];
for (let y = 2015, m = 7; y < 2026 || m <= 9; m === 12 ? ((m = 1), y++) : m++) stock.push([dayFromYmd(y, m, 1), 2000 * 1.005 ** ((y - 2015) * 12 + m - 7)]);

describe("buildDca with a chosen start month", () => {
  it("keeps the old behaviour by default: first full month after bitcoin's first close (Aug 2015)", () => {
    const x = buildDca(closes, stock)!;
    expect(x.startIso).toBe("2015-08-01");
    expect(buildDca(closes, stock, "2015-07")!.startIso).toBe("2015-08-01");
  });
  it("starts on the 1st of the chosen month and recomputes the contributions", () => {
    const def = buildDca(closes, stock)!;
    const x = buildDca(closes, stock, "2020-03")!;
    expect(x.startIso).toBe("2020-03-01");
    expect(isoFromDay(dayFromYmd(2020, 3, 1))).toBe("2020-03-01");
    expect(x.months).toBeLessThan(def.months);
    expect(x.contributedUsd).toBe(x.months * 1000);
    expect(x.startBtcUsd).toBeCloseTo(300 * 1.0003 ** (dayFromYmd(2020, 3, 1) - first), 6);
    expect(x.chart.length).toBeGreaterThan(60);
  });
});
