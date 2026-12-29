"use client";

/**
 * Total balance of the selected accounts over time: BTC (orange area, left
 * scale) and its USD value at each day's close (blue line, right scale).
 * Same library and look as HoldingsChart.tsx.
 */
import { AreaSeries, ColorType, createChart, type IChartApi, type ISeriesApi, LineSeries, type UTCTimestamp } from "lightweight-charts";
import { useEffect, useRef } from "react";
import { formatBtcAmount, formatUsdWhole } from "@/lib/format";
import type { BalancePoint } from "@/lib/necta/flows";

const ORANGE = "#f7931a";
const BLUE = "#60a5fa";
const DAY = 86_400;

export function BalanceChart({ points, priceOn }: { points: BalancePoint[]; priceOn: (day: number) => number | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const btcRef = useRef<ISeriesApi<"Area"> | null>(null);
  const usdRef = useRef<ISeriesApi<"Line"> | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    const chart = createChart(ref.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: "#8b8b98" },
      grid: { vertLines: { color: "#1c1c24" }, horzLines: { color: "#1c1c24" } },
      leftPriceScale: { visible: true, borderColor: "#26262f" },
      rightPriceScale: { visible: true, borderColor: "#26262f" },
      timeScale: { borderColor: "#26262f", fixLeftEdge: true, fixRightEdge: true, minBarSpacing: 0.01 },
      localization: { dateFormat: "yyyy-MM-dd" },
    });
    chartRef.current = chart;
    usdRef.current = chart.addSeries(LineSeries, {
      color: BLUE,
      lineWidth: 2,
      priceLineVisible: false,
      priceScaleId: "right",
      priceFormat: { type: "custom", minMove: 1, formatter: formatUsdWhole },
    });
    btcRef.current = chart.addSeries(AreaSeries, {
      lineColor: ORANGE,
      topColor: `${ORANGE}55`,
      bottomColor: `${ORANGE}00`,
      lineWidth: 2,
      priceLineVisible: false,
      priceScaleId: "left",
    });
    return () => {
      chart.remove();
      chartRef.current = null;
      btcRef.current = null;
      usdRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!btcRef.current || !usdRef.current) return;
    const max = points.reduce((m, p) => Math.max(m, p.sats), 0) / 1e8;
    const decimals = max >= 10 ? 2 : max >= 1 ? 3 : max >= 0.01 ? 5 : 8;
    btcRef.current.applyOptions({ priceFormat: { type: "custom", minMove: 1e-8, formatter: (v: number) => formatBtcAmount(v, decimals) } });
    btcRef.current.setData(points.map((p) => ({ time: (p.day * DAY) as UTCTimestamp, value: p.sats / 1e8 })));
    usdRef.current.setData(
      points.flatMap((p) => {
        const price = priceOn(p.day);
        return price === null ? [] : [{ time: (p.day * DAY) as UTCTimestamp, value: (p.sats / 1e8) * price }];
      }),
    );
    chartRef.current?.timeScale().fitContent();
  }, [points, priceOn]);

  return (
    <div className="relative h-64 sm:h-72">
      <div ref={ref} className="absolute inset-0" />
    </div>
  );
}
