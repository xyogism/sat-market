"use client";

/**
 * Charts of the analysis page's entry-point section:
 *   MiniHeatmap      a small income x saving rate map for one switch date (small multiples)
 *   SwitchDateChart  the outcome for one income and saving rate, by switch date (every month),
 *                    on a symmetric-log axis (2016 starts are 100x bigger than 2024 ones)
 */
import { useMemo, useState } from "react";
import { type ColorScale, formatMetric, formatRate } from "./SensHeatmap";
import { formatDate, formatUsdWhole } from "@/lib/format";
import { type Day, isoFromDay, ymd } from "@/lib/standard/days";
import { type Metric, metricValue, type Outcome, scanColumn } from "@/lib/standard/sensitivity";

export function MiniHeatmap({
  rates,
  cells,
  metric,
  vsDollars,
  scale,
}: {
  rates: number[];
  /** cells[col][row], rows ascending rates. */
  cells: (Outcome | null)[][];
  metric: Metric;
  vsDollars: boolean;
  scale: ColorScale;
}) {
  const cols = cells.length;
  const rows = rates.length;
  // A rough tipping line from this coarse grid (midway between the last row with debt and the first without).
  const line = cells.map((col, c) => {
    const scan = scanColumn(rates, col.map((o) => (o ? o.ranOutDay !== null : null)));
    if (scan.status !== "between") return null;
    const r = (scan.lo! + scan.hi!) / 2;
    const y = ((rates[rows - 1] - r) / (rates[rows - 1] - rates[0] || 1)) * (rows - 1) + 0.5;
    return `${c + 0.5},${y}`;
  });
  return (
    <div className="relative">
      <div className="grid gap-px" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, 0.55rem)` }} aria-hidden>
        {[...rates.keys()].reverse().map((ri) =>
          cells.map((col, ci) => {
            const o = col[ri];
            return <div key={`${ci}-${ri}`} className={o ? "" : "animate-pulse bg-card"} style={o ? { background: scale.color(metricValue(o, metric, vsDollars)) } : undefined} />;
          }),
        )}
      </div>
      <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${cols} ${rows}`} preserveAspectRatio="none" aria-hidden>
        {line.filter(Boolean).length > 1 && (
          <polyline points={line.filter(Boolean).join(" ")} fill="none" stroke="white" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
        )}
      </svg>
    </div>
  );
}

// ---- Outcome by switch date ------------------------------------------------------------------

export interface SwitchPoint {
  day: Day;
  value: number;
  ranOut: boolean;
}

const W = 640;
const H = 240;
const PAD = { left: 64, right: 12, top: 12, bottom: 28 };

/** Symmetric log: linear near 0, logarithmic far from it. */
const symlog = (v: number, k: number) => Math.asinh(v / k);

export function SwitchDateChart({
  points,
  entries,
  metric,
  selectedDay,
  onPick,
  caption,
}: {
  points: SwitchPoint[];
  entries: { label: string; day: Day }[];
  metric: Metric;
  selectedDay: Day | null;
  onPick: (day: Day) => void;
  caption: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const geo = useMemo(() => {
    if (points.length < 2) return null;
    const x0 = points[0].day;
    const x1 = points[points.length - 1].day;
    const max = Math.max(...points.map((p) => Math.abs(p.value)), 1e-12);
    const k = max / 500;
    const lo = Math.min(0, ...points.map((p) => symlog(p.value, k)));
    const hi = Math.max(0, ...points.map((p) => symlog(p.value, k)));
    const x = (d: Day) => PAD.left + ((d - x0) / (x1 - x0 || 1)) * (W - PAD.left - PAD.right);
    const y = (v: number) => PAD.top + ((hi - symlog(v, k)) / (hi - lo || 1)) * (H - PAD.top - PAD.bottom);
    // Ticks: 0 and powers of ten (x1, x3) that fit.
    const maxV = Math.max(...points.map((p) => p.value));
    const minV = Math.min(...points.map((p) => p.value));
    const ticks: number[] = [0];
    for (let e = -8; e <= 12; e++) {
      for (const m of [1, 3]) {
        const t = m * 10 ** e;
        if (t < k * 2) continue;
        if (t <= maxV * 1.05) ticks.push(t);
        if (-t >= minV * 1.05) ticks.push(-t);
      }
    }
    // Keep ticks at least 18px apart.
    const kept: number[] = [];
    for (const t of ticks.sort((a, b) => a - b)) if (kept.every((u) => Math.abs(y(u) - y(t)) >= 18)) kept.push(t);
    const years: number[] = [];
    for (let yr = ymd(x0).year + 1; yr <= ymd(x1).year; yr++) years.push(yr);
    return { x, y, ticks: kept, years, x0, x1 };
  }, [points]);

  if (!geo) return <div className="h-60 animate-pulse rounded-lg bg-card" />;
  const { x, y } = geo;
  const path = points.map((p, i) => `${i ? "L" : "M"}${x(p.day).toFixed(1)},${y(p.value).toFixed(1)}`).join(" ");
  const h = hover !== null ? points[hover] : null;

  return (
    <figure className="flex flex-col gap-1">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full touch-none select-none"
        role="img"
        aria-label={caption}
        onMouseLeave={() => setHover(null)}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const px = ((e.clientX - box.left) / box.width) * W;
          let best = 0;
          for (let i = 1; i < points.length; i++) if (Math.abs(x(points[i].day) - px) < Math.abs(x(points[best].day) - px)) best = i;
          setHover(best);
        }}
        onClick={() => hover !== null && onPick(points[hover].day)}
      >
        {geo.ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} stroke={t === 0 ? "#9ca3af" : "#2a2d33"} strokeDasharray={t === 0 ? undefined : "2 3"} />
            <text x={PAD.left - 6} y={y(t) + 3} textAnchor="end" fontSize={10} fill="#9ca3af" fontFamily="monospace">
              {formatMetric(t, metric).replace(" sats", "")}
            </text>
          </g>
        ))}
        {geo.years.map((yr) => {
          const d = Math.round(Date.UTC(yr, 0, 1) / 86_400_000);
          return (
            <text key={yr} x={x(d)} y={H - 10} textAnchor="middle" fontSize={10} fill="#9ca3af">
              {yr % 2 === 0 || geo.years.length < 8 ? yr : ""}
            </text>
          );
        })}
        {entries.map((e) => (
          <g key={e.label}>
            <line x1={x(e.day)} x2={x(e.day)} y1={PAD.top} y2={H - PAD.bottom} stroke="#38bdf8" strokeOpacity={0.35} />
          </g>
        ))}
        {selectedDay !== null && selectedDay >= geo.x0 && selectedDay <= geo.x1 && (
          <line x1={x(selectedDay)} x2={x(selectedDay)} y1={PAD.top} y2={H - PAD.bottom} stroke="#f7931a" strokeWidth={1.5} />
        )}
        <path d={path} fill="none" stroke="#f7931a" strokeWidth={2} />
        {points.map((p) => (p.ranOut ? <circle key={p.day} cx={x(p.day)} cy={y(p.value)} r={2.5} fill="#f05252" /> : null))}
        {h && (
          <g>
            <circle cx={x(h.day)} cy={y(h.value)} r={4} fill="white" />
            <rect x={Math.min(x(h.day) + 8, W - 180)} y={PAD.top} width={170} height={36} rx={4} fill="#0b0c0e" stroke="#2a2d33" />
            <text x={Math.min(x(h.day) + 16, W - 172)} y={PAD.top + 15} fontSize={11} fill="#f3f4f6">
              Switch {formatDate(isoFromDay(h.day))}
            </text>
            <text x={Math.min(x(h.day) + 16, W - 172)} y={PAD.top + 29} fontSize={11} fill={h.value < 0 ? "#f05252" : "#f7931a"} fontFamily="monospace">
              {metric === "usd" ? formatUsdWhole(h.value) : formatMetric(h.value, metric)}
              {h.ranOut ? " · ran out" : ""}
            </text>
          </g>
        )}
      </svg>
      <figcaption className="text-xs text-muted">{caption}</figcaption>
    </figure>
  );
}

export { formatRate };
