"use client";

/**
 * Net worth chart for the Bitcoin Standard calculator: on a Bitcoin
 * Standard (orange area), after tax (light orange line, when taxes are on)
 * and staying in dollars (blue), with a USD / sats toggle. After today the
 * lines turn dashed (the projection) and a "Today" marker shows the switch.
 * Same library and look as PriceChart.tsx, but the data comes in as a prop
 * (the calculator computes it in the browser) instead of a fetch.
 * Saved scenarios from the projection lab can be drawn on top as extra
 * thin lines (`compare`).
 */
import {
  AreaSeries,
  ColorType,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  LineSeries,
  LineStyle,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { useEffect, useRef, useState } from "react";
import { splitProjected, type TimedPoint, todayTime } from "./chartData";
import { formatSatsNumber, formatUsdWhole, SATS_PER_BTC } from "@/lib/format";

export interface StandardChartPoint extends TimedPoint {
  standardUsd: number;
  afterTaxUsd: number;
  dollarsUsd: number;
  standardSats: number;
  afterTaxSats: number;
  dollarsSats: number;
}
type Unit = "usd" | "sats";

/** A saved scenario drawn on top: net worth per day (after tax when taxed). */
export interface CompareLine {
  id: string;
  name: string;
  color: string;
  /** [unix seconds, usd, btc price that day] */
  points: [time: number, usd: number, btcUsd: number][];
}

const ORANGE = "#f7931a";
const LIGHT_ORANGE = "#fcd29a";
const BLUE = "#60a5fa";

interface Lines {
  standard: ISeriesApi<"Area">;
  standardProj: ISeriesApi<"Line">;
  afterTax: ISeriesApi<"Line">;
  afterTaxProj: ISeriesApi<"Line">;
  dollars: ISeriesApi<"Line">;
  dollarsProj: ISeriesApi<"Line">;
  markers: ISeriesMarkersPluginApi<Time>;
}

export function StandardChart({
  points,
  showAfterTax,
  compare = [],
}: {
  points: StandardChartPoint[];
  showAfterTax: boolean;
  compare?: CompareLine[];
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const linesRef = useRef<Lines | null>(null);
  const compareRef = useRef<ISeriesApi<"Line">[]>([]);
  const [unit, setUnit] = useState<Unit>("usd");
  const hasProjection = points.some((p) => p.projected);

  // 1) Create the chart and its series once; remove them on unmount.
  useEffect(() => {
    if (!containerRef.current) return;
    const chart = createChart(containerRef.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "#8b8b98" },
      grid: { vertLines: { color: "#1c1c24" }, horzLines: { color: "#1c1c24" } },
      rightPriceScale: { borderColor: "#26262f" },
      // A tiny minimum bar spacing lets ~4,000 daily points fit a phone-width chart.
      timeScale: { borderColor: "#26262f", fixLeftEdge: true, fixRightEdge: true, minBarSpacing: 0.01 },
      localization: { dateFormat: "yyyy-MM-dd" },
    });
    chartRef.current = chart;
    const line = (color: string, dashed: boolean, width: 1 | 2 = 2) =>
      chart.addSeries(LineSeries, {
        color,
        lineWidth: width,
        lineStyle: dashed ? LineStyle.Dashed : LineStyle.Solid,
        priceLineVisible: false,
        lastValueVisible: dashed, // one price label per line: at the end of the projection, else at today
      });
    // Dollars first, so the Bitcoin Standard lines are drawn on top.
    const dollars = line(BLUE, false);
    const dollarsProj = line(BLUE, true);
    const standard = chart.addSeries(AreaSeries, {
      lineColor: ORANGE,
      topColor: `${ORANGE}55`,
      bottomColor: `${ORANGE}00`,
      lineWidth: 2,
      priceLineVisible: false,
    });
    const standardProj = line(ORANGE, true);
    const afterTax = line(LIGHT_ORANGE, false, 1);
    const afterTaxProj = line(LIGHT_ORANGE, true, 1);
    linesRef.current = {
      standard,
      standardProj,
      afterTax,
      afterTaxProj,
      dollars,
      dollarsProj,
      markers: createSeriesMarkers(standard, []),
    };
    return () => {
      chart.remove();
      chartRef.current = null;
      linesRef.current = null;
      compareRef.current = [];
    };
  }, []);

  // 2) Redraw whenever the numbers, the unit or the after-tax switch change.
  useEffect(() => {
    const l = linesRef.current;
    if (!l) return;
    const priceFormat = {
      type: "custom" as const,
      minMove: 1,
      formatter: (v: number) => (unit === "usd" ? formatUsdWhole(v) : formatSatsNumber(v)),
    };
    const usd = unit === "usd";
    const pairs: [ISeriesApi<"Area" | "Line">, ISeriesApi<"Line">, (p: StandardChartPoint) => number][] = [
      [l.standard, l.standardProj, (p) => (usd ? p.standardUsd : p.standardSats)],
      [l.afterTax, l.afterTaxProj, (p) => (usd ? p.afterTaxUsd : p.afterTaxSats)],
      [l.dollars, l.dollarsProj, (p) => (usd ? p.dollarsUsd : p.dollarsSats)],
    ];
    for (const [hist, proj, value] of pairs) {
      const { hist: h, proj: pr } = splitProjected(points, value);
      hist.applyOptions({ priceFormat, lastValueVisible: pr.length === 0 });
      proj.applyOptions({ priceFormat });
      hist.setData(h);
      proj.setData(pr);
    }
    l.afterTax.applyOptions({ visible: showAfterTax });
    l.afterTaxProj.applyOptions({ visible: showAfterTax });
    const today = todayTime(points);
    l.markers.setMarkers(today ? [{ time: today, position: "aboveBar", color: "#e5e5ea", shape: "arrowDown", text: "Today" }] : []);
    chartRef.current?.timeScale().fitContent();
  }, [points, unit, showAfterTax]);

  // 3) Saved-scenario lines: rebuilt whenever the list or the unit changes.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    for (const s of compareRef.current) chart.removeSeries(s);
    compareRef.current = compare.map((c) => {
      const series = chart.addSeries(LineSeries, {
        color: c.color,
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: true,
        priceFormat: {
          type: "custom",
          minMove: 1,
          formatter: (v: number) => (unit === "usd" ? formatUsdWhole(v) : formatSatsNumber(v)),
        },
      });
      series.setData(
        c.points.map(([time, usd, price]) => ({
          time: time as UTCTimestamp,
          value: unit === "usd" ? usd : (usd / price) * SATS_PER_BTC,
        })),
      );
      return series;
    });
  }, [compare, unit]);

  return (
    <section className="rounded-xl border border-line bg-card p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <span className="flex items-center gap-2">
            <span className="h-0.5 w-4 rounded" style={{ background: ORANGE }} /> Bitcoin Standard
          </span>
          {showAfterTax && (
            <span className="flex items-center gap-2">
              <span className="h-px w-4 rounded" style={{ background: LIGHT_ORANGE }} /> After tax
            </span>
          )}
          <span className="flex items-center gap-2">
            <span className="h-0.5 w-4 rounded" style={{ background: BLUE }} /> Staying in dollars
          </span>
          {compare.map((c) => (
            <span key={c.id} className="flex items-center gap-2">
              <span className="h-0.5 w-4 rounded" style={{ background: c.color }} /> <span className="max-w-56 truncate">{c.name}</span>
            </span>
          ))}
          {hasProjection && (
            <span className="flex items-center gap-2 text-muted">
              <span className="w-4 border-t-2 border-dashed border-muted" /> Projected
            </span>
          )}
        </div>
        <div className="flex rounded-md border border-line p-0.5 text-sm">
          {(["usd", "sats"] as const).map((u) => (
            <button
              key={u}
              onClick={() => setUnit(u)}
              className={`rounded px-2.5 py-1 font-medium ${u === unit ? "bg-line text-white" : "text-muted"}`}
            >
              {u === "sats" ? "sats" : "USD"}
            </button>
          ))}
        </div>
      </div>
      <div className="relative h-72 sm:h-80">
        <div ref={containerRef} className="absolute inset-0" />
      </div>
      <p className="mt-2 text-right text-xs text-muted">
        Net worth at each day&apos;s BTC close (UTC){unit === "sats" ? ", converted to sats at that close" : ""}
        {hasProjection ? "; dashed after today: assumed prices, not a forecast" : ""}
        {compare.length > 0 ? `; thin lines: saved scenarios${showAfterTax ? " (after tax)" : ""}` : ""}
      </p>
    </section>
  );
}
