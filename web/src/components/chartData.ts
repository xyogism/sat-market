/**
 * Helpers for the calculator's charts: split a daily series into the real
 * part (solid line) and the projected part (dashed), sharing the "today"
 * point so the two lines join without a gap.
 */
import type { LineData, UTCTimestamp } from "lightweight-charts";

export interface TimedPoint {
  /** Unix timestamp in seconds (midnight UTC of the day). */
  time: number;
  projected: boolean;
}

export function splitProjected<T extends TimedPoint>(points: T[], value: (p: T) => number) {
  const hist: LineData<UTCTimestamp>[] = [];
  const proj: LineData<UTCTimestamp>[] = [];
  for (const p of points) (p.projected ? proj : hist).push({ time: p.time as UTCTimestamp, value: value(p) });
  if (proj.length > 0 && hist.length > 0) proj.unshift(hist[hist.length - 1]);
  return { hist, proj };
}

/** Time of the last real point (today), or null when nothing is projected. */
export function todayTime(points: TimedPoint[]): UTCTimestamp | null {
  let last: number | null = null;
  for (const p of points) {
    if (p.projected) return last as UTCTimestamp | null;
    last = p.time;
  }
  return null;
}
