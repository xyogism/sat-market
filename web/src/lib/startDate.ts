/**
 * The "measure from" month of the everyday-prices pages and the lecture deck
 * (/goods, /goods/[slug], /goods/lecture, the home strip and /present).
 *
 * The choice is a month, written "YYYY-MM": `?from=2020-03` in the address
 * bar (shareable), kept in a cookie and localStorage too so /goods and
 * /present stay in sync. Pure and client-safe (no database, no `server-only`).
 *
 *   default  2015-07  the first month with BTC daily candles = the old fixed start
 *   min      2015-07  earliest month any item has data for
 *   max      the latest full month minus one (so there is always at least one
 *            month to compare with), e.g. on 2026-10-09: latest full month is
 *            2026-09, max is 2026-08
 *
 * Items whose own history starts later than the chosen month use their own
 * first month (see getGoodsLatest) and say "starts <Month Year>".
 */
export const START_COOKIE = "satmarket_from";
export const START_STORAGE_KEY = "satmarket.from";
export const DEFAULT_FROM = "2015-07";
export const MIN_FROM = "2015-07";

export interface FromBounds {
  min: string;
  max: string;
}

const FROM_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** "2026-08" shifted by n months. */
export function shiftYm(ym: string, n: number): string {
  const [y, m] = ym.split("-").map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

/** The month `now` is in, "YYYY-MM" (UTC). */
export const ymOf = (now: Date) => now.toISOString().slice(0, 7);

/** Earliest and latest choosable month as of `now`: the latest full month is last month, the max is the one before. */
export function fromBounds(now: Date = new Date()): FromBounds {
  const max = shiftYm(ymOf(now), -2);
  return { min: MIN_FROM, max: max < MIN_FROM ? MIN_FROM : max };
}

/** True for a well-formed "YYYY-MM" (month 01-12). */
export const isYm = (s: unknown): s is string => typeof s === "string" && FROM_RE.test(s);

/**
 * A `from` value from a URL / cookie / storage: anything that isn't a real
 * "YYYY-MM" (or "YYYY-MM-01") falls back to the default; a real month outside
 * the bounds is clamped to them.
 */
export function parseFrom(raw: string | string[] | null | undefined, bounds: FromBounds = fromBounds()): string {
  const s = Array.isArray(raw) ? raw[0] : raw;
  if (typeof s !== "string") return DEFAULT_FROM;
  const ym = /^\d{4}-\d{2}-01$/.test(s) ? s.slice(0, 7) : s;
  if (!isYm(ym)) return DEFAULT_FROM;
  return ym < bounds.min ? bounds.min : ym > bounds.max ? bounds.max : ym;
}

/** "2020-03" -> "2020-03-01" (the form the database and item months use). */
export const fromDate = (ym: string) => `${ym}-01`;

const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTHS_SHORT = MONTHS_LONG.map((m) => m.slice(0, 3));

/** "2020-03" -> "March 2020" */
export const fromLabel = (ym: string) => `${MONTHS_LONG[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

/** "2020-03" -> "Mar 2020" (same style as formatMonth in lib/goods.ts). */
export const fromShort = (ym: string) => `${MONTHS_SHORT[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

export const isDefaultFrom = (ym: string) => ym === DEFAULT_FROM;

/** Month numbers (1-12) choosable in `year` under `bounds`. */
export function monthsInYear(year: number, bounds: FromBounds): number[] {
  const lo = Number(bounds.min.slice(0, 4)) === year ? Number(bounds.min.slice(5)) : 1;
  const hi = Number(bounds.max.slice(0, 4)) === year ? Number(bounds.max.slice(5)) : 12;
  return Array.from({ length: Math.max(0, hi - lo + 1) }, (_, i) => lo + i);
}

/** Years choosable under `bounds`. */
export function yearsIn(bounds: FromBounds): number[] {
  const a = Number(bounds.min.slice(0, 4));
  const b = Number(bounds.max.slice(0, 4));
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
}

/**
 * Query string for in-app links: `?from=` only when it isn't the default
 * (the cookie carries the choice between pages anyway), plus `loc` if given.
 */
export function pageQuery(opts: { loc?: string | null; from?: string }): string {
  const p = new URLSearchParams();
  if (opts.loc) p.set("loc", opts.loc);
  if (opts.from && !isDefaultFrom(opts.from)) p.set("from", opts.from);
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** Ratio change from `then` to `now` (0.1 = +10%); null when `then` is missing or zero. */
export function changeFrom(then: number | null | undefined, now: number | null | undefined): number | null {
  return then != null && now != null && then !== 0 && Number.isFinite(then) && Number.isFinite(now) ? now / then - 1 : null;
}
