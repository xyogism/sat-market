"use client";

/**
 * Interactive price chart (TradingView's open-source lightweight-charts).
 *
 * - Range buttons (e.g. 1D / 1M / 1Y / 5Y) fetch `${historyUrl}?range=...`,
 *   an API route returning { points: [{ time, usd, sats }, ...] }.
 *   Everyday goods use /api/goods/[slug].
 * - The sats / USD toggle switches which series is drawn, without refetching.
 *   With `bothOption` there's a third choice, "Both": sats (orange, right
 *   scale) and USD (blue, left scale) on one chart, so you can see a price
 *   rise in dollars while it falls in sats.
 *
 * This is a client component because charts draw on a <canvas> in the browser.
 */
import { AreaSeries, ColorType, LineSeries, PriceScaleMode, createChart, type IChartApi, type ISeriesApi, type UTCTimestamp } from "lightweight-charts";
import { useEffect, useRef, useState } from "react";
import { Change } from "./Change";
import { formatSatsNumber, formatUsd } from "@/lib/format";

interface Point {
  time: number;
  usd: number;
  sats: number;
}
type Unit = "sats" | "usd" | "both";

const COLORS = { sats: "#f7931a", usd: "#60a5fa" } as const;
/** "1y" -> "1Y", "all" -> "All" */
const rangeLabel = (r: string) => (r === "all" ? "All" : r.toUpperCase());

/** "5Y change", or "change since Mar 2020" for a labelled range that already says "Since ...". */
const changeLabel = (range: string, label: (r: string) => string) => (/^since /i.test(label(range)) ? `Change since ${label(range).slice(6)}` : `${label(range)} change`);

interface PriceChartProps {
  /** API route that returns the points; `?range=<range>` is appended. */
  historyUrl: string;
  /** Range buttons, e.g. ["1d", "1m", "1y", "5y"]. */
  ranges: readonly string[];
  defaultRange: string;
  /** Unit shown first. */
  defaultUnit?: Unit;
  /** Show the sats / USD toggle (hidden for BTC, which is always 100M sats). */
  unitToggle?: boolean;
  /** Monthly data: no times on the axis, and a different footnote. */
  monthly?: boolean;
  /** Colour a falling price green (for things you buy, see <Change invert>). */
  invertChange?: boolean;
  /** Offer a "Both" view: sats and USD on two price scales. */
  bothOption?: boolean;
  /** Show a "Log" toggle (log price scales), on by default when given. */
  logOption?: boolean;
  /** Button text for ranges that aren't "1Y" / "All", e.g. { from: "Since Mar 2020" }. */
  rangeLabels?: Record<string, string>;
}

export function PriceChart({
  historyUrl,
  ranges,
  defaultRange,
  defaultUnit = "sats",
  unitToggle = true,
  monthly = false,
  invertChange = false,
  bothOption = false,
  logOption = false,
  rangeLabels = {},
}: PriceChartProps) {
  const label = (r: string) => rangeLabels[r] ?? rangeLabel(r);
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Area"> | null>(null);
  const usdSeriesRef = useRef<ISeriesApi<"Line"> | null>(null); // the USD line of the "Both" view

  const [range, setRange] = useState(defaultRange);
  const [unit, setUnit] = useState<Unit>(defaultUnit);
  // Log scale: a 99% fall in sats and a 40% rise in dollars both stay readable.
  const [log, setLog] = useState(logOption);
  // The last fetch result, tagged with the URL it came from. If the tag
  // doesn't match the current URL, a new fetch is in flight ("loading").
  const url = `${historyUrl}${historyUrl.includes("?") ? "&" : "?"}range=${range}`;
  const [result, setResult] = useState<{ url: string; points?: Point[]; error?: string } | null>(null);
  const loading = result?.url !== url;
  const points = loading ? null : (result.points ?? null);
  const error = loading ? null : (result.error ?? null);

  // 1) Create the chart once when the component mounts; remove it on unmount.
  useEffect(() => {
    if (!containerRef.current) return;
    const chart = createChart(containerRef.current, {
      autoSize: true, // follow the container's size (mobile friendly)
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "#8b8b98" },
      grid: { vertLines: { color: "#1c1c24" }, horzLines: { color: "#1c1c24" } },
      rightPriceScale: { borderColor: "#26262f" },
      timeScale: {
        borderColor: "#26262f",
        timeVisible: !monthly,
        secondsVisible: false,
        fixLeftEdge: monthly, // monthly charts: keep the first month's label fully visible
      },
    });
    chartRef.current = chart;
    seriesRef.current = chart.addSeries(AreaSeries, { lineWidth: 2 });
    usdSeriesRef.current = chart.addSeries(LineSeries, {
      lineWidth: 2,
      color: COLORS.usd,
      priceScaleId: "left",
      priceFormat: { type: "custom", minMove: 0.01, formatter: (p: number) => formatUsd(p) },
    });
    return () => {
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
      usdSeriesRef.current = null;
    };
  }, [monthly]);

  // 2) Fetch data whenever the URL (ticker or range) changes.
  useEffect(() => {
    let cancelled = false; // ignore late responses if the user clicked another range
    fetch(url)
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
        if (!cancelled) setResult({ url, points: body.points });
      })
      .catch((err: Error) => {
        if (!cancelled) setResult({ url, error: err.message });
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  // 3) Draw whenever the data or the unit changes.
  useEffect(() => {
    const series = seriesRef.current;
    const usdLine = usdSeriesRef.current;
    if (!series || !usdLine || !points) return;
    const main = unit === "usd" ? "usd" : "sats"; // "both": the area is sats, the extra line USD
    const color = COLORS[main];
    series.applyOptions({
      lineColor: color,
      topColor: `${color}55`, // translucent fill under the line
      bottomColor: `${color}00`,
      priceFormat: {
        type: "custom",
        minMove: main === "usd" ? 0.01 : 1,
        formatter: (p: number) => (main === "usd" ? formatUsd(p) : formatSatsNumber(p)),
      },
    });
    series.setData(points.map((p) => ({ time: p.time as UTCTimestamp, value: p[main] })));
    usdLine.setData(unit === "both" ? points.map((p) => ({ time: p.time as UTCTimestamp, value: p.usd })) : []);
    const mode = log ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal;
    chartRef.current?.applyOptions({
      leftPriceScale: { visible: unit === "both", borderColor: "#26262f", mode },
      rightPriceScale: { mode },
    });
    chartRef.current?.timeScale().fitContent();
  }, [points, unit, log]);

  const change = (u: "sats" | "usd") => {
    const first = points?.[0]?.[u];
    const last = points?.[points.length - 1]?.[u];
    return first && last ? last / first - 1 : null;
  };
  const units: Unit[] = bothOption ? ["sats", "usd", "both"] : ["sats", "usd"];

  return (
    <section className="rounded-xl border border-line bg-card p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1">
          {ranges.map((r) => (
            <button
              key={r}
              onClick={() => setRange(r)}
              className={`rounded-md px-3 py-1.5 text-sm font-medium ${
                r === range ? "bg-btc text-black" : "text-muted hover:bg-line hover:text-white"
              }`}
            >
              {label(r)}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3 text-sm">
          {unit === "both" ? (
            <span className="text-muted">
              {changeLabel(range, label)}{" "}
              <span style={{ color: COLORS.sats }}>sats</span>{" "}
              <Change value={change("sats")} className="font-medium" invert={invertChange} /> ·{" "}
              <span style={{ color: COLORS.usd }}>USD</span>{" "}
              <Change value={change("usd")} className="font-medium" invert={invertChange} />
            </span>
          ) : (
            <span className="text-muted">
              {changeLabel(range, label)} <Change value={change(unit)} className="font-medium" invert={invertChange} />
            </span>
          )}
          {logOption && (
            <button
              onClick={() => setLog(!log)}
              className={`rounded-md border border-line px-2.5 py-1 font-medium ${log ? "bg-line text-white" : "text-muted"}`}
              title="Logarithmic price scale"
            >
              Log
            </button>
          )}
          {unitToggle && (
            <div className="flex rounded-md border border-line p-0.5">
              {units.map((u) => (
                <button
                  key={u}
                  onClick={() => setUnit(u)}
                  className={`rounded px-2.5 py-1 font-medium ${u === unit ? "bg-line text-white" : "text-muted"}`}
                >
                  {u === "sats" ? "sats" : u === "usd" ? "USD" : "Both"}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="relative h-72 sm:h-96">
        <div ref={containerRef} className="absolute inset-0" />
        {(loading || error || points?.length === 0) && (
          <div className="absolute inset-0 flex items-center justify-center text-sm text-muted">
            {loading ? "Loading…" : (error ?? "No data for this range yet.")}
          </div>
        )}
      </div>
      <p className="mt-2 text-right text-xs text-muted">
        {unit === "both" && "Sats: orange area, right scale. USD: blue line, left scale. "}
        {monthly ? "Monthly values; sats at each month's average BTC price" : "Times in UTC"}
      </p>
    </section>
  );
}
