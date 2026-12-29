"use client";

/**
 * The sensitivity heatmap: take-home income (columns, log steps) x saving
 * rate (rows, highest on top). Each cell is colored by the chosen outcome on a
 * diverging scale centered on 0 (debt red, wealth orange to green), with:
 *   - the tipping line (lowest saving rate with no debt, per income) drawn over it;
 *   - a dot in cells where BTC ran out at some point (even if they recovered);
 *   - markers for typical Americans (BLS presets) at their income and saving rate;
 *   - a tooltip with the exact numbers on hover; a click opens that setup in
 *     the calculator. On touch screens the first tap pins the details (with
 *     an "Open in the calculator" link) instead.
 * A CSS grid of links (keyboard and middle-click friendly) with an SVG overlay
 * for the line.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { formatBtcAmount, formatDate, formatSatsCompact, formatUsdCompact, formatUsdWhole } from "@/lib/format";
import { isoFromDay } from "@/lib/standard/days";
import { type Metric, metricValue, type Outcome, SATS_PER_BTC, type TippingResult } from "@/lib/standard/sensitivity";

// ---- Color scale -----------------------------------------------------------------------

type RGB = [number, number, number];
const hex = (h: string): RGB => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB;
const NEUTRAL = hex("#24272d");
const NEG: [number, RGB][] = [
  [0, NEUTRAL],
  [0.35, hex("#7f1d1d")],
  [1, hex("#f05252")],
];
const POS: [number, RGB][] = [
  [0, NEUTRAL],
  [0.3, hex("#7c3d0c")],
  [0.65, hex("#f7931a")],
  [1, hex("#22c55e")],
];
function ramp(stops: [number, RGB][], t: number): string {
  for (let i = 1; i < stops.length; i++) {
    const [t1, c1] = stops[i];
    if (t <= t1) {
      const [t0, c0] = stops[i - 1];
      const f = (t - t0) / (t1 - t0 || 1);
      return `rgb(${c0.map((c, k) => Math.round(c + (c1[k] - c) * f)).join(",")})`;
    }
  }
  return `rgb(${stops[stops.length - 1][1].join(",")})`;
}

export interface ColorScale {
  color: (v: number) => string;
  /** The ramp itself: t in [-1, 1] (for the legend). */
  colorAt: (t: number) => string;
  minValue: number;
  maxValue: number;
}

/**
 * Diverging scale centered on 0. Each side is scaled to its own extreme on a
 * symmetric-log curve (asinh), so a -$18k debt still shows next to +$400k.
 */
export function colorScale(values: number[]): ColorScale {
  const finite = values.filter(Number.isFinite);
  const maxValue = Math.max(0, ...finite);
  const minValue = Math.min(0, ...finite);
  const curve = (v: number, m: number) => (m <= 0 ? 0 : Math.asinh(v / (m / 200)) / Math.asinh(200));
  return {
    minValue,
    maxValue,
    colorAt: (t) => (t < 0 ? ramp(NEG, -t) : ramp(POS, t)),
    color: (v) => (!Number.isFinite(v) ? "transparent" : v >= 0 ? ramp(POS, curve(v, maxValue)) : ramp(NEG, curve(-v, -minValue))),
  };
}

export function formatMetric(v: number, metric: Metric): string {
  if (!Number.isFinite(v)) return "—";
  if (metric === "usd") return formatUsdCompact(v);
  if (metric === "sats") return formatSatsCompact(v);
  return formatBtcAmount(v, Math.abs(v) >= 10 ? 1 : Math.abs(v) >= 1 ? 2 : 3);
}

export const formatIncomeShort = (usd: number) => formatUsdCompact(usd).replace(".0K", "K");
export const formatRate = (r: number) => `${Math.round(r * 1000) / 10}%`;

// ---- The heatmap -------------------------------------------------------------------------

export interface HeatMarker {
  label: string;
  incomeUsd: number;
  rate: number;
}

export interface HeatmapProps {
  incomes: number[];
  /** Ascending fractions. */
  rates: number[];
  /** cells[col][rowIndex in rates]: null = not computed yet (or n/a). */
  cells: (Outcome | null)[][];
  metric: Metric;
  vsDollars: boolean;
  /** Per income column; null = not computed yet. */
  tipping: (TippingResult | null)[];
  markers: HeatMarker[];
  hrefFor: (col: number, row: number) => string;
  /** Shown in the tooltip: "on Dec 31, 2030" etc. */
  targetLabel: string;
  taxed: boolean;
}

/** Where a value falls on the column axis (log interpolation between column incomes), in column units. */
export function incomeX(incomes: number[], v: number): number | null {
  if (incomes.length === 0 || v < incomes[0] || v > incomes[incomes.length - 1]) return null;
  for (let i = 0; i < incomes.length - 1; i++) {
    if (v <= incomes[i + 1]) return i + 0.5 + Math.log(v / incomes[i]) / Math.log(incomes[i + 1] / incomes[i]);
  }
  return incomes.length - 0.5;
}

/** Where a saving rate falls on the row axis (top = highest rate), in row units (cell centers at .5). */
export function rateY(rates: number[], r: number): number {
  const n = rates.length;
  if (n === 1) return 0.5;
  const lo = rates[0];
  const hi = rates[n - 1];
  return ((hi - r) / (hi - lo)) * (n - 1) + 0.5;
}

/** Narrowest cell (px) that still fits a label like "$1.2M" or "$164.2K" at 10px. */
const LABEL_MIN_CELL_PX = 50;

export function SensHeatmap(p: HeatmapProps) {
  const { incomes, rates, cells, metric, vsDollars } = p;
  const cols = incomes.length;
  const rows = rates.length;
  const [hover, setHover] = useState<[number, number] | null>(null);
  const [pinned, setPinned] = useState<[number, number] | null>(null);
  const [canHover, setCanHover] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setCanHover(window.matchMedia("(hover: hover) and (pointer: fine)").matches), 0);
    return () => clearTimeout(t);
  }, []);

  // Print the number in a cell only when it fits whole (a clipped "$164..." looks like a bug); the color and the tooltip carry the rest.
  const gridRef = useRef<HTMLDivElement>(null);
  const [cellPx, setCellPx] = useState(0);
  useEffect(() => {
    const el = gridRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setCellPx(el.clientWidth / Math.max(cols, 1)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [cols]);
  const showLabels = cellPx >= LABEL_MIN_CELL_PX;

  const values = useMemo(() => cells.map((col) => col.map((o) => (o ? metricValue(o, metric, vsDollars) : NaN))), [cells, metric, vsDollars]);
  const scale = useMemo(() => colorScale(values.flat()), [values]);

  // Tipping line: one point per column with a tipping point inside the search range.
  const line = p.tipping.map((t, col) => {
    if (!t) return null;
    if (t.status === "between" && t.rate !== null) return { x: col + 0.5, y: Math.min(Math.max(rateY(rates, t.rate), 0), rows), clipped: t.rate < rates[0] || t.rate > rates[rows - 1] };
    if (t.status === "always") return { x: col + 0.5, y: rows, clipped: true };
    return { x: col + 0.5, y: 0, clipped: true };
  });
  const segments: { x: number; y: number }[][] = [];
  let seg: { x: number; y: number }[] = [];
  for (const pt of line) {
    if (pt) seg.push(pt);
    else if (seg.length) {
      segments.push(seg);
      seg = [];
    }
  }
  if (seg.length) segments.push(seg);

  const active = (canHover ? hover : pinned) ?? null;
  const detail = active ? cells[active[0]]?.[active[1]] : null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-2">
        {/* Y axis */}
        <div className="flex w-10 shrink-0 flex-col text-right font-mono text-[10px] text-muted sm:w-12 sm:text-xs" aria-hidden>
          {[...rates].reverse().map((r, i) => (
            <div key={r} className="flex flex-1 items-center justify-end" style={{ minHeight: 0 }}>
              {i % (rows > 20 ? 2 : 1) === 0 ? formatRate(r) : ""}
            </div>
          ))}
        </div>
        <div className="relative min-w-0 flex-1">
          <div
            ref={gridRef}
            className="grid gap-px rounded-md bg-line/40"
            style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(1.1rem, 1.6rem))` }}
            role="grid"
            aria-label="Outcome by income and saving rate"
            onMouseLeave={() => setHover(null)}
          >
            {[...rates.keys()].reverse().map((ri) =>
              incomes.map((inc, ci) => {
                const o = cells[ci]?.[ri] ?? null;
                const v = values[ci]?.[ri] ?? NaN;
                const isActive = active && active[0] === ci && active[1] === ri;
                return (
                  <a
                    key={`${ci}-${ri}`}
                    href={o ? p.hrefFor(ci, ri) : undefined}
                    role="gridcell"
                    aria-label={`${formatUsdWhole(inc)} a year, saving ${formatRate(rates[ri])}: ${o ? formatMetric(v, metric) : "calculating"}`}
                    onMouseEnter={() => setHover([ci, ri])}
                    onFocus={() => setHover([ci, ri])}
                    onClick={(e) => {
                      if (!o) return e.preventDefault();
                      if (!canHover && !(pinned && pinned[0] === ci && pinned[1] === ri)) {
                        e.preventDefault();
                        setPinned([ci, ri]);
                      }
                    }}
                    className={`relative flex items-center justify-center overflow-hidden text-[10px] leading-none font-medium ${
                      o ? "cursor-pointer" : "animate-pulse bg-card"
                    } ${isActive ? "z-10 outline-2 outline-white" : ""}`}
                    style={o ? { background: scale.color(v), color: v > scale.maxValue * 0.5 && v > 0 ? "#111" : "#f3f4f6" } : undefined}
                  >
                    {showLabels && <span className="px-0.5 whitespace-nowrap">{o ? formatMetric(v, metric).replace(" sats", "") : ""}</span>}
                    {o?.ranOutDay !== null && o?.ranOutDay !== undefined && (
                      <span className="absolute top-0.5 right-0.5 h-1.5 w-1.5 rounded-full bg-white/80" title="BTC ran out at some point" />
                    )}
                  </a>
                );
              }),
            )}
          </div>
          {/* Tipping line */}
          <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${cols} ${rows}`} preserveAspectRatio="none" aria-hidden>
            {segments.map((s, i) => (
              <polyline
                key={i}
                points={s.map((pt) => `${pt.x},${pt.y}`).join(" ")}
                fill="none"
                stroke="white"
                strokeWidth={2.5}
                strokeDasharray={s.every((pt) => pt) ? undefined : "4 3"}
                vectorEffect="non-scaling-stroke"
                strokeLinejoin="round"
              />
            ))}
          </svg>
          {/* Typical Americans */}
          {p.markers.map((m) => {
            const x = incomeX(incomes, m.incomeUsd);
            if (x === null) return null;
            const below = m.rate < rates[0];
            const above = m.rate > rates[rows - 1];
            const y = below ? rows - 0.2 : above ? 0.2 : rateY(rates, m.rate);
            return (
              <div
                key={m.label}
                className="pointer-events-none absolute flex -translate-x-1/2 -translate-y-1/2 items-center gap-1"
                style={{ left: `${(x / cols) * 100}%`, top: `${(y / rows) * 100}%` }}
              >
                <span className={`block h-2.5 w-2.5 rounded-full border-2 border-black bg-sky-300 ${below || above ? "ring-1 ring-sky-300" : ""}`} />
                <span className="rounded bg-black/70 px-1 text-[9px] whitespace-nowrap text-sky-200 sm:text-[10px]">
                  {m.label}
                  {below ? ` ↓ ${formatRate(m.rate)}` : above ? ` ↑ ${formatRate(m.rate)}` : ""}
                </span>
              </div>
            );
          })}
          {/* Tooltip (pointer devices) */}
          {canHover && hover && detail && (
            <div
              className="pointer-events-none absolute z-20 w-64 rounded-lg border border-line bg-bg/95 p-3 text-xs shadow-xl"
              style={{
                left: `${((hover[0] + (hover[0] > cols / 2 ? -0.2 : 1.2)) / cols) * 100}%`,
                top: `${((rows - 1 - hover[1]) / rows) * 100}%`,
                transform: hover[0] > cols / 2 ? "translateX(-100%)" : undefined,
              }}
              role="tooltip"
            >
              <CellDetail o={detail} income={incomes[hover[0]]} rate={rates[hover[1]]} targetLabel={p.targetLabel} taxed={p.taxed} />
              <p className="mt-2 text-btc">Click to open this setup in the calculator</p>
            </div>
          )}
        </div>
      </div>
      {/* X axis */}
      <div className="flex gap-2" aria-hidden>
        <div className="w-10 shrink-0 sm:w-12" />
        <div className="grid flex-1 font-mono text-[9px] text-muted sm:text-[11px]" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {incomes.map((inc, i) => (
            <div key={inc} className={`text-center whitespace-nowrap ${i % 3 !== 0 ? "invisible sm:visible" : ""}`}>
              {formatIncomeShort(inc)}
            </div>
          ))}
        </div>
      </div>
      <p className="-mt-1 text-center text-xs text-muted">Yearly take-home income (after income tax) → · ↑ saving rate</p>

      <Legend scale={scale} metric={metric} vsDollars={vsDollars} />

      {/* Pinned details (touch) */}
      {!canHover && pinned && detail && (
        <div className="rounded-lg border border-line bg-bg p-3 text-sm" data-testid="pinned-cell">
          <CellDetail o={detail} income={incomes[pinned[0]]} rate={rates[pinned[1]]} targetLabel={p.targetLabel} taxed={p.taxed} />
          <a href={p.hrefFor(pinned[0], pinned[1])} className="mt-3 block rounded-lg bg-btc px-3 py-2 text-center font-semibold text-black">
            Open this setup in the calculator
          </a>
        </div>
      )}
    </div>
  );
}

function Legend({ scale, metric, vsDollars }: { scale: ColorScale; metric: Metric; vsDollars: boolean }) {
  const ts = [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1].filter((t) => (t < 0 ? scale.minValue < 0 : t > 0 ? scale.maxValue > 0 : true));
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted">
      <div className="flex items-center gap-2">
        <span className="font-mono">{formatMetric(scale.minValue, metric)}</span>
        <div
          className="h-3 w-40 rounded sm:w-56"
          style={{ background: `linear-gradient(to right, ${ts.map((t) => scale.colorAt(t)).join(", ")})` }}
          aria-hidden
        />
        <span className="font-mono">{formatMetric(scale.maxValue, metric)}</span>
      </div>
      <span>{vsDollars ? "Bitcoin Standard minus staying in dollars" : metric === "btc" ? "BTC held" : "Net worth on a Bitcoin Standard"} · red = less than 0</span>
      <span className="flex items-center gap-1">
        <span className="inline-block h-0.5 w-5 bg-white" /> tipping point (no debt above)
      </span>
      <span className="flex items-center gap-1">
        <span className="inline-block h-1.5 w-1.5 rounded-full bg-white/80" /> BTC ran out at some point
      </span>
      <span className="flex items-center gap-1">
        <span className="inline-block h-2.5 w-2.5 rounded-full border-2 border-black bg-sky-300" /> typical Americans (BLS)
      </span>
    </div>
  );
}

export function CellDetail({ o, income, rate, targetLabel, taxed }: { o: Outcome; income: number; rate: number | null; targetLabel: string; taxed: boolean }) {
  const diff = o.netWorthUsd - o.dollarsUsd;
  return (
    <div className="flex flex-col gap-1">
      <p className="font-medium text-white">
        {formatUsdWhole(income)}/yr take-home{rate !== null && <>, saving {formatRate(rate)}</>}
      </p>
      {rate !== null && <p className="text-muted">Spending {formatUsdWhole((income / 12) * (1 - rate))}/month (grows with income)</p>}
      <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
        <dt className="text-muted">Net worth{taxed ? " after tax" : ""}</dt>
        <dd className={`text-right font-mono ${o.netWorthUsd < 0 ? "text-down" : "text-white"}`}>{formatUsdWhole(o.netWorthUsd)}</dd>
        <dt className="text-muted">In sats</dt>
        <dd className="text-right font-mono">{formatSatsCompact((o.netWorthUsd / o.btcUsd) * SATS_PER_BTC)}</dd>
        <dt className="text-muted">BTC held</dt>
        <dd className="text-right font-mono">{formatBtcAmount(o.btc, 4)}</dd>
        <dt className="text-muted">Staying in dollars</dt>
        <dd className="text-right font-mono">{formatUsdWhole(o.dollarsUsd)}</dd>
        <dt className="text-muted">Difference</dt>
        <dd className={`text-right font-mono ${diff < 0 ? "text-down" : "text-up"}`}>
          {diff >= 0 ? "+" : ""}
          {formatUsdWhole(diff)}
        </dd>
      </dl>
      <p className={o.ranOutDay !== null ? "text-down" : "text-up"}>
        {o.ranOutDay !== null ? `BTC ran out on ${formatDate(isoFromDay(o.ranOutDay))} (debt after that)` : "BTC never ran out"}
      </p>
      <p className="text-muted">
        {targetLabel} · BTC {formatUsdWhole(o.btcUsd)} · {o.method.toUpperCase()}
      </p>
    </div>
  );
}
