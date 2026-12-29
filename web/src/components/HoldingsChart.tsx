"use client";

/**
 * What the Bitcoin Standard scenario actually holds over time: BTC (orange,
 * left scale, in BTC or sats) and cash (blue, right scale, USD). Cash is the
 * buffer kept at the switch, spent down before any BTC is sold, and goes
 * negative only if BTC runs out too (debt). One point per simulated day;
 * dashed after today (the projection).
 *
 * Same library and dark look as StandardChart.tsx; two price scales so a few
 * BTC and thousands of dollars can share one chart.
 *
 * `actual` (optional): the BTC the user really holds per the NECTA Map's
 * watch-only wallets and exchange imports (green, left scale), to compare
 * the plan with reality.
 */
import {
  AreaSeries,
  type AutoscaleInfo,
  type AutoscaleInfoProvider,
  ColorType,
  createChart,
  type IChartApi,
  type ISeriesApi,
  LineSeries,
  LineStyle,
  type UTCTimestamp,
} from "lightweight-charts";
import { useEffect, useRef, useState } from "react";
import { splitProjected, type TimedPoint } from "./chartData";
import { formatBtcAmount, formatSatsNumber, formatUsdWhole, SATS_PER_BTC } from "@/lib/format";

export interface HoldingsChartPoint extends TimedPoint {
  btc: number;
  cashUsd: number;
}
/** Real holdings on a day (NECTA Map), BTC. */
export interface ActualHoldingsPoint {
  time: number;
  btc: number;
}
type Unit = "btc" | "sats";

const ORANGE = "#f7931a";
const BLUE = "#60a5fa";
const GREEN = "#4ade80";

/** Decimals for the BTC axis, from the largest amount on the chart: ₿12.3, ₿1.23, ₿0.0123, ₿0.000123. */
function btcDecimals(maxBtc: number): number {
  return maxBtc >= 10 ? 1 : maxBtc >= 1 ? 2 : maxBtc >= 0.01 ? 4 : 6;
}

/**
 * Keep $0 / ₿0 in view, and give a flat line some room: with no buffer the
 * cash is $0 every day, which would otherwise get an axis of "-$6 ... $6".
 */
const includeZero: AutoscaleInfoProvider = (original) => {
  const info = original();
  if (!info?.priceRange) return info;
  const minValue = Math.min(info.priceRange.minValue, 0);
  const maxValue = Math.max(info.priceRange.maxValue, 0, minValue + 1e-8);
  return { ...info, priceRange: { minValue, maxValue } };
};

export function HoldingsChart({ points, actual }: { points: HoldingsChartPoint[]; actual?: ActualHoldingsPoint[] }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const btcRef = useRef<ISeriesApi<"Area"> | null>(null);
  const btcProjRef = useRef<ISeriesApi<"Line"> | null>(null);
  const cashRef = useRef<ISeriesApi<"Line"> | null>(null);
  const cashProjRef = useRef<ISeriesApi<"Line"> | null>(null);
  const actualRef = useRef<ISeriesApi<"Line"> | null>(null);
  const [unit, setUnit] = useState<Unit>("btc");

  // 1) Create the chart and its two series once; remove them on unmount.
  useEffect(() => {
    if (!containerRef.current) return;
    const chart = createChart(containerRef.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "#8b8b98" },
      grid: { vertLines: { color: "#1c1c24" }, horzLines: { color: "#1c1c24" } },
      leftPriceScale: { visible: true, borderColor: "#26262f" },
      rightPriceScale: { visible: true, borderColor: "#26262f" },
      // A tiny minimum bar spacing lets ~4,000 daily points fit a phone-width chart.
      timeScale: { borderColor: "#26262f", fixLeftEdge: true, fixRightEdge: true, minBarSpacing: 0.01 },
      localization: { dateFormat: "yyyy-MM-dd" },
    });
    chartRef.current = chart;
    const cashScale = (original: () => AutoscaleInfo | null) => {
      const info = includeZero(original);
      if (!info?.priceRange) return info;
      // A flat $0 line (no buffer) sits at the bottom of a $0 - $100 axis instead of mid-chart.
      const { minValue, maxValue } = info.priceRange;
      return { ...info, priceRange: { minValue, maxValue: Math.max(maxValue, minValue + 100) } };
    };
    const cashLine = (dashed: boolean) =>
      chart.addSeries(LineSeries, {
        color: BLUE,
        lineWidth: 2,
        lineStyle: dashed ? LineStyle.Dashed : LineStyle.Solid,
        priceLineVisible: false,
        priceScaleId: "right",
        priceFormat: { type: "custom", minMove: 1, formatter: formatUsdWhole },
        autoscaleInfoProvider: cashScale,
      });
    cashRef.current = cashLine(false);
    cashProjRef.current = cashLine(true);
    btcRef.current = chart.addSeries(AreaSeries, {
      lineColor: ORANGE,
      topColor: `${ORANGE}55`,
      bottomColor: `${ORANGE}00`,
      lineWidth: 2,
      priceLineVisible: false,
      priceScaleId: "left",
      autoscaleInfoProvider: includeZero,
    });
    btcProjRef.current = chart.addSeries(LineSeries, {
      color: ORANGE,
      lineWidth: 2,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      priceScaleId: "left",
      autoscaleInfoProvider: includeZero,
    });
    actualRef.current = chart.addSeries(LineSeries, {
      color: GREEN,
      lineWidth: 2,
      priceLineVisible: false,
      priceScaleId: "left",
      autoscaleInfoProvider: includeZero,
    });
    return () => {
      chart.remove();
      actualRef.current = null;
      chartRef.current = null;
      btcRef.current = null;
      btcProjRef.current = null;
      cashRef.current = null;
      cashProjRef.current = null;
    };
  }, []);

  // 2) Redraw whenever the numbers or the BTC unit change.
  useEffect(() => {
    const [btc, btcProj, cash, cashProj] = [btcRef.current, btcProjRef.current, cashRef.current, cashProjRef.current];
    if (!btc || !btcProj || !cash || !cashProj) return;
    const decimals = btcDecimals(points.reduce((max, p) => Math.max(max, Math.abs(p.btc)), 0));
    const priceFormat =
      unit === "btc"
        ? { type: "custom" as const, minMove: 1e-8, formatter: (v: number) => formatBtcAmount(v, decimals) }
        : { type: "custom" as const, minMove: 1, formatter: formatSatsNumber };
    const btcData = splitProjected(points, (p) => (unit === "btc" ? p.btc : p.btc * SATS_PER_BTC));
    const cashData = splitProjected(points, (p) => p.cashUsd);
    const projecting = btcData.proj.length > 0;
    // One price label per line: at the end of the projection, else at today.
    btc.applyOptions({ priceFormat, lastValueVisible: !projecting });
    btcProj.applyOptions({ priceFormat });
    cash.applyOptions({ lastValueVisible: !projecting });
    btc.setData(btcData.hist);
    btcProj.setData(btcData.proj);
    cash.setData(cashData.hist);
    cashProj.setData(cashData.proj);
    // Only on the chart's days (a lightweight-charts time scale is shared by every series).
    const days = new Set(points.map((p) => p.time));
    actualRef.current?.applyOptions({ priceFormat });
    actualRef.current?.setData(
      (actual ?? []).filter((a) => days.has(a.time)).map((a) => ({ time: a.time as UTCTimestamp, value: unit === "btc" ? a.btc : a.btc * SATS_PER_BTC })),
    );
    chartRef.current?.timeScale().fitContent();
  }, [points, unit, actual]);

  // The legend shows today's holdings (the last real day), not the projection's end.
  const real = points.filter((p) => !p.projected);
  const last = real[real.length - 1] ?? points[points.length - 1];
  const hasProjection = real.length < points.length;
  const cashAlwaysZero = points.every((p) => Math.abs(p.cashUsd) < 0.5);

  return (
    <section className="rounded-xl border border-line bg-card p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">What you hold on a Bitcoin Standard</h2>
          <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <span className="flex items-center gap-2">
              <span className="h-0.5 w-4 rounded" style={{ background: ORANGE }} /> BTC held
              {last && (
                <span className="font-mono text-xs text-muted">
                  {unit === "btc" ? formatBtcAmount(last.btc, 4) : `${formatSatsNumber(last.btc * SATS_PER_BTC)} sats`}
                </span>
              )}
              <span className="text-xs text-muted">(left)</span>
            </span>
            <span className="flex items-center gap-2">
              <span className="h-0.5 w-4 rounded" style={{ background: BLUE }} /> Cash
              {last && <span className="font-mono text-xs text-muted">{formatUsdWhole(last.cashUsd)}</span>}
              <span className="text-xs text-muted">(right)</span>
            </span>
            {actual && actual.length > 0 && (
              <span className="flex items-center gap-2">
                <span className="h-0.5 w-4 rounded" style={{ background: GREEN }} /> Your actual BTC
                <span className="font-mono text-xs text-muted">
                  {unit === "btc" ? formatBtcAmount(actual[actual.length - 1].btc, 4) : `${formatSatsNumber(actual[actual.length - 1].btc * SATS_PER_BTC)} sats`}
                </span>
                <span className="text-xs text-muted">(NECTA Map)</span>
              </span>
            )}
            {hasProjection && (
              <span className="flex items-center gap-2 text-muted">
                <span className="w-4 border-t-2 border-dashed border-muted" /> Projected
              </span>
            )}
          </div>
        </div>
        <div className="flex rounded-md border border-line p-0.5 text-sm">
          {(["btc", "sats"] as const).map((u) => (
            <button
              key={u}
              onClick={() => setUnit(u)}
              className={`rounded px-2.5 py-1 font-medium ${u === unit ? "bg-line text-white" : "text-muted"}`}
            >
              {u === "sats" ? "sats" : "BTC"}
            </button>
          ))}
        </div>
      </div>
      <div className="relative h-64 sm:h-72">
        <div ref={containerRef} className="absolute inset-0" />
      </div>
      <p className="mt-2 text-right text-xs text-muted">
        {cashAlwaysZero
          ? "No cash buffer: everything is in BTC, and bills are paid by selling it"
          : "Cash: your buffer, spent before any BTC (below $0 = debt)"}
        . End of each day (UTC){hasProjection ? "; legend values are today's" : ""}.
      </p>
    </section>
  );
}
