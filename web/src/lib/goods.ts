/**
 * Everyday consumer prices: shared types and display helpers. No database
 * access here (that's in lib/queries.ts), so this is safe to import from
 * client components too.
 *
 * Reminder of what the numbers mean (see db/migrations/archive/001_consumer.sql):
 *   kind "price"   - an actual dollar price, e.g. a dozen eggs (BLS average price).
 *   kind "index"   - a CPI index turned into dollars: `baseUsd` in `baseMonth`,
 *                    moved with the index since then.
 *   kind "curated" - a researched list price, e.g. Netflix per month.
 * Sats = USD / (average BTC close of that month) * 100,000,000.
 *
 * Sats prices FALL when bitcoin's purchasing power rises: if eggs cost the
 * same in dollars but BTC doubles, they cost half as many sats.
 */
import { formatPct, formatSats, formatUsd, SATS_PER_BTC } from "./format";
import { changeFrom, DEFAULT_FROM, fromDate, fromShort } from "./startDate";

/** Every item's history starts here (or later, see `historyNote`): July 2015, the first month with BTC daily candles. The default "measure from" month. */
export const GOODS_FIRST_MONTH = "2015-07-01";

/** The federal minimum wage, $7.25 an hour since July 24, 2009 (U.S. Department of Labor). */
export const FEDERAL_MIN_WAGE = 7.25;

export type GoodsKind = "price" | "index" | "curated";

export interface GoodsItem {
  slug: string;
  name: string;
  category: string;
  unit: string;
  kind: GoodsKind;
  source: string;
  seriesId: string | null;
  sourceUrl: string | null;
  description: string;
  /** "YYYY-MM-DD" (first of the month), only for kind "index". */
  baseMonth: string | null;
  baseUsd: number | null;
  baseSourceUrl: string | null;
  /** Why the history starts after July 2015, has holes, or is spliced (null: complete). */
  historyNote: string | null;
  /** How often the source publishes: "monthly" | "quarterly" | "semiannual" | "annual". */
  frequency: string;
}

/** An item with its newest monthly value and how it changed. */
export interface GoodsLatest extends GoodsItem {
  /** "YYYY-MM-DD", first day of the newest month we have (null: no data yet). */
  month: string | null;
  usd: number | null;
  sats: number | null;
  /** Average BTC/USD close of that month, used for the conversion. */
  btcUsd: number | null;
  /** Ratios versus the same month 1, 5 and 10 years earlier (0.1 = +10%). */
  change1ySats: number | null;
  change5ySats: number | null;
  change10ySats: number | null;
  change1yUsd: number | null;
  change5yUsd: number | null;
  change10yUsd: number | null;
  /** The item's first month (July 2015, or later when the history starts later) and its prices then. */
  firstMonth: string | null;
  firstUsd: number | null;
  firstSats: number | null;
  /** Ratios versus the first month. */
  changeStartSats: number | null;
  changeStartUsd: number | null;
}

/** The comparison periods, in table order. */
export const CHANGE_PERIODS = [
  { id: "1y", label: "1Y", sats: "change1ySats", usd: "change1yUsd" },
  { id: "5y", label: "5Y", sats: "change5ySats", usd: "change5yUsd" },
  { id: "10y", label: "10Y", sats: "change10ySats", usd: "change10yUsd" },
  { id: "start", label: "Since start", sats: "changeStartSats", usd: "changeStartUsd" },
] as const satisfies readonly { id: string; label: string; sats: keyof GoodsLatest; usd: keyof GoodsLatest }[];

/** Column / card title of the "since the start" change for the chosen month ("2020-03" -> "Since Mar 2020"). */
export const sinceLabel = (from: string = DEFAULT_FROM) => `Since ${fromShort(from)}`;

/**
 * True if the item's history starts after the chosen month `from` ("YYYY-MM",
 * default July 2015): its "since" change is then measured from its own first month.
 */
export const startsLate = (item: Pick<GoodsLatest, "firstMonth">, from: string = DEFAULT_FROM) => !!item.firstMonth && item.firstMonth > fromDate(from);

/** "starts Nov 2019" for an item whose data begins after the chosen month, else null. */
export const startsNote = (item: Pick<GoodsLatest, "firstMonth">, from: string = DEFAULT_FROM): string | null =>
  startsLate(item, from) ? `starts ${formatMonth(item.firstMonth!)}` : null;

/** A researched price change of a curated item (subscriptions). */
export interface PriceChange {
  effectiveDate: string; // "YYYY-MM-DD"
  priceUsd: number;
  sourceName: string;
  sourceUrl: string;
  note: string | null;
}

/** Chart ranges for monthly data, measured back from the newest month; "from" starts at the chosen month (?from=), "all" is the full history. */
export const GOODS_RANGES = ["1y", "5y", "10y", "from", "all"] as const;
export type GoodsRange = (typeof GOODS_RANGES)[number];
export const isGoodsRange = (r: string | null): r is GoodsRange => GOODS_RANGES.includes(r as GoodsRange);

/** Section headings on the home page, in display order. */
export const CATEGORIES: { id: string; label: string }[] = [
  { id: "overall", label: "Cost of living" },
  { id: "food", label: "Food" },
  { id: "housing", label: "Housing" },
  { id: "transportation", label: "Transportation" },
  { id: "education", label: "Education" },
  { id: "health", label: "Health" },
  { id: "tech", label: "Tech and fun" },
  { id: "subscriptions", label: "Subscriptions (per month)" },
  { id: "benchmarks", label: "Benchmarks: work, income, assets" },
];

/**
 * The lecture highlights: the most striking sats-vs-dollars comparisons, in
 * this order (items without data are skipped).
 */
export const HIGHLIGHT_SLUGS = [
  "median-home",
  "household-basket",
  "college-tuition",
  "min-wage-hour",
  "big-mac",
  "rent",
  "median-income",
  "gasoline",
  "eggs",
  "new-car",
  "sp500",
  "gold",
] as const;

/** Sats as "1,234 sats", or "₿0.0123" style BTC once it's a lot of sats (≥ 1,000,000). */
export function formatSatsOrBtc(sats: number): string {
  if (sats < 1_000_000) return formatSats(sats);
  const btc = sats / SATS_PER_BTC;
  return `₿${btc.toLocaleString("en-US", { maximumFractionDigits: btc >= 10 ? 1 : btc >= 1 ? 2 : 4 })}`;
}

/** "a dozen eggs", "a median new home", ... the noun used in highlight sentences. */
function noun(item: GoodsLatest): string {
  const special: Record<string, string> = {
    "median-home": "The median new U.S. home",
    "household-basket": "A month of living (rent, groceries, gas, power, Netflix)",
    "college-tuition": "A year of public in-state college tuition",
    "min-wage-hour": "An hour of federal minimum-wage work",
    "big-mac": "A Big Mac",
    rent: "A month of median rent",
    "median-income": "The median household's yearly income",
    gasoline: "A gallon of gas",
    eggs: "A dozen eggs",
    "new-car": "An average new car",
    sp500: "One unit of the S&P 500",
    gold: "An ounce of gold",
  };
  return special[item.slug] ?? `${item.name} (${itemQuantity(item)})`;
}

export interface Highlight {
  slug: string;
  /** "The median new U.S. home" */
  subject: string;
  /** e.g. "cost ₿1,103 in Jul 2015 and ₿5.9 in Aug 2026" */
  sats: string;
  /** e.g. "In dollars: $296,400 → $410,700 (+38.56%)" */
  usd: string;
  changeSats: number;
  changeUsd: number;
  /** "starts Nov 2019" when the item's data begins after the chosen month (the numbers use its own first month). */
  note: string | null;
}

/**
 * One highlight sentence pair for an item with a start-to-latest history
 * (null otherwise, including when the start is the latest month itself).
 * `from` is the chosen start month: items starting later get a "starts ..." note.
 */
export function highlight(item: GoodsLatest, from: string = DEFAULT_FROM): Highlight | null {
  if (item.firstSats == null || item.sats == null || item.firstUsd == null || item.usd == null || !item.firstMonth || !item.month) return null;
  if (item.firstMonth >= item.month) return null;
  const verb = item.category === "benchmarks" && item.slug !== "sp500" && item.slug !== "gold" ? "was worth" : "cost";
  const changeSats = changeFrom(item.firstSats, item.sats);
  const changeUsd = changeFrom(item.firstUsd, item.usd);
  if (changeSats == null || changeUsd == null) return null;
  return {
    slug: item.slug,
    subject: noun(item),
    sats: `${verb} ${formatSatsOrBtc(item.firstSats)} in ${formatMonth(item.firstMonth)} and ${formatSatsOrBtc(item.sats)} in ${formatMonth(item.month)} (${formatPct(changeSats)} in sats)`,
    usd: `In dollars: ${formatGoodsUsd(item.firstUsd)} → ${formatGoodsUsd(item.usd)} (${formatPct(changeUsd)})`,
    changeSats,
    changeUsd,
    note: startsNote(item, from),
  };
}

/** Hours of federal minimum-wage work a dollar price takes, e.g. 0.8 for a $5.80 burger. */
export const minimumWageHours = (usd: number) => usd / FEDERAL_MIN_WAGE;

/**
 * Months missing between the first and last month of a monthly history,
 * as ranges: [["2018-06-01", "2018-08-01"], ["2025-10-01", "2025-10-01"]].
 * `months` are "YYYY-MM-01", oldest first.
 */
export function missingMonths(months: string[]): [string, string][] {
  const out: [string, string][] = [];
  for (let i = 1; i < months.length; i++) {
    const expected = nextMonth(months[i - 1]);
    if (months[i] !== expected) out.push([expected, prevMonth(months[i])]);
  }
  return out;
}

const shiftMonth = (month: string, n: number) => {
  const d = new Date(`${month.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
};
const nextMonth = (m: string) => shiftMonth(m, 1);
const prevMonth = (m: string) => shiftMonth(m, -1);

/** Slugs look like "eggs" or "new-car". Returns null for anything else. */
export function normalizeSlug(input: string): string | null {
  const s = decodeURIComponent(input).trim().toLowerCase();
  return /^[a-z0-9-]{1,40}$/.test(s) ? s : null;
}

/** "2026-08-01" -> "Aug 2026" */
export function formatMonth(isoDate: string): string {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    year: "numeric",
  });
}

/**
 * The quantity a price refers to, e.g. "1 dozen", "per month",
 * "$1,000 of Jan 2021 prices", "Average new car".
 */
export function itemQuantity(item: GoodsItem): string {
  if (item.kind === "curated" || item.unit === "month") return "per month";
  if (item.unit === "year") return "per year";
  if (item.unit === "hour") return "per hour";
  if (item.kind === "index") {
    if (item.unit === "car") return "Average new car, CPI-adjusted";
    const base = item.baseMonth ? formatMonth(item.baseMonth) : "base-month";
    return `${formatBaseUsd(item.baseUsd ?? 0)} of ${base} prices`;
  }
  return /^\d/.test(item.unit) ? item.unit : `1 ${item.unit}`;
}

/** A round starting amount without cents: 100 -> "$100", 1000 -> "$1,000". */
export function formatBaseUsd(usd: number): string {
  return `$${usd.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

/** Dollar price with enough precision for cheap items: "$0.196" (per kWh), "$2.27", "$49,155". */
export function formatGoodsUsd(usd: number): string {
  return usd < 1 ? `$${usd.toFixed(3)}` : formatUsd(usd);
}
