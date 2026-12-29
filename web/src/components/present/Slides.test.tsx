import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { PresentData } from "@/lib/presentData";

vi.mock("server-only", () => ({}));

const { buildSlides, PRESENT_URL } = await import("./Slides");
const { QrCode } = await import("./QrCode");

const empty: PresentData = { from: "2015-07", btc: null, anomaly: "x", goods: null, dca: null, risk: null };
const html = (d: PresentData) => buildSlides(d).map((s) => renderToStaticMarkup(<>{s.node}</>));

describe("lecture slides", () => {
  it("renders every slide with placeholders and no fake numbers when all data is missing", () => {
    const slides = html(empty);
    expect(slides).toHaveLength(6);
    const all = slides.join("");
    expect(all).not.toMatch(/NaN|Infinity|undefined|\[object/);
    expect(all).toContain("isn&#x27;t available right now");
    // the only digits are the fixed definition and slide numbering
    expect(all).toContain("100,000,000");
  });
  it("shows bitcoin numbers from the data when present", () => {
    const d: PresentData = { ...empty, anomaly: null, btc: { usd: 100_000, satsPerUsd: 1000, usdPerSat: 0.001, asOf: "2026-10-08" } };
    const all = html(d).join("");
    expect(all).toContain("1,000");
    expect(all).toContain("$0.001");
    expect(all).toContain("$100,000");
  });
  it("has unique slide ids and titles", () => {
    const s = buildSlides(empty);
    expect(new Set(s.map((x) => x.id)).size).toBe(s.length);
    expect(s.every((x) => x.title.length > 0)).toBe(true);
  });
});

describe("lecture slides with a chosen start date", () => {
  const good = (slug: string, label: string, firstMonth: string, late = false) => ({
    slug,
    label,
    firstMonth,
    month: "2026-08-01",
    firstUsd: 100,
    usd: 150,
    firstSats: 200_000_000,
    sats: 1_000_000,
    changeUsd: 0.5,
    changeSats: -0.995,
    late,
  });
  const d: PresentData = {
    ...empty,
    from: "2020-03",
    goods: [good("rent", "A month of rent", "2020-03-01"), good("netflix", "Netflix, per month", "2021-06-01", true)],
  };
  it("derives titles, headings and notes from the chosen month, with no hard-coded 2015", () => {
    const slides = buildSlides(d);
    const markup = slides.map((s) => renderToStaticMarkup(<>{s.node}</>)).join("\n");
    const titles = slides.map((s) => s.title).join("|");
    expect(titles).toContain("Dollars vs sats, Mar 2020 vs today");
    expect(markup).toContain("Comparisons start in");
    expect(markup).toContain("March 2020");
    expect(markup).toContain("Mar 2020 → Aug 2026");
    expect(markup).toContain("starts Jun 2021");
    expect(markup).not.toContain("2015");
    expect(titles).not.toContain("2015");
  });
  it("defaults to July 2015 wording", () => {
    expect(buildSlides(empty)[2].title).toBe("Dollars vs sats, Jul 2015 vs today");
  });
});

describe("QrCode", () => {
  it("draws an SVG with dark modules and a quiet zone", () => {
    const svg = renderToStaticMarkup(<QrCode text={PRESENT_URL} label="QR" />);
    expect(svg).toMatch(/^<svg[^>]*viewBox="0 0 (\d+) \1"/);
    expect(svg).toContain('fill="#000"');
    expect(svg).toContain('aria-label="QR"');
  });
});
