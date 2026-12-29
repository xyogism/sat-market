/**
 * The everyday prices page's location setting: "what do these things cost
 * where I live?". Pure (no database, no browser APIs), so it runs on the
 * server (lib/locationServer.ts), in client components and in tests.
 *
 * Every item gets a local price by ONE method, in this order of preference
 * (LOCAL_METHODS; the page shows which one with a note):
 *
 *   1. "area"     - a real BLS average price for the place: the BLS metro area
 *                   (gasoline and electricity, ~20 big metros), else the
 *                   Census region the state or metro is in (eggs, milk,
 *                   beef, chicken, bread, bananas, coffee, gasoline,
 *                   electricity). Measured monthly since 2015 (stored by the
 *                   worker in consumer_prices_area). Used only when the series
 *                   covers the item's whole history; otherwise method 2.
 *   2. "rpp"      - an ESTIMATE: the national price x the place's BEA Regional
 *                   Price Parity for the matching category (rents for rent,
 *                   goods for goods, other services for services, all items
 *                   for the CPI basket), year by year 2015-2024, 2024's held
 *                   for later months (lib/locationData.ts).
 *   3. "derived"  - the grocery bag and a month of living: the same sums as
 *                   nationally, of the LOCAL prices of their parts.
 *   4. "national" - no adjustment, with the reason: one nationwide price
 *                   (subscriptions), a national figure (median home, income,
 *                   federal minimum wage), or a market price (gold, S&P 500).
 *
 * Sats are computed the same way as nationally: local USD / the month's
 * average BTC close x 100,000,000.
 */
import type { GoodsLatest } from "./goods";
import { LOCATION_DATA, RPP_YEARS } from "./locationData";
import { type LocationGroup, US } from "./locationConst";

export type RegionCode = "0100" | "0200" | "0300" | "0400";
export type RppCategory = "all" | "goods" | "housing" | "utilities" | "other";

export interface LocationDef {
  /** URL / cookie id: "ca" (state), "san-francisco" (metro). */
  id: string;
  name: string;
  kind: "state" | "metro";
  /** Two-letter state (a metro's principal state). */
  state: string;
  region: RegionCode;
  /** Metros: Census CBSA code and BEA's full name. */
  cbsa?: string;
  beaName?: string;
  /** BLS metro area code with its own gasoline / electricity prices. */
  blsArea?: string;
  /** BEA RPPs per category for RPP_YEARS (U.S. = 100). */
  rpp: Record<RppCategory, number[]>;
}

export { LOCATION_COOKIE, LOCATION_STORAGE_KEY, US } from "./locationConst";
export const LOCATIONS: LocationDef[] = LOCATION_DATA;

export const REGION_NAMES: Record<RegionCode, string> = {
  "0100": "Northeast",
  "0200": "Midwest",
  "0300": "South",
  "0400": "West",
};

export const RPP_LABELS: Record<RppCategory, string> = {
  all: "all items",
  goods: "goods",
  housing: "housing (rents)",
  utilities: "utilities",
  other: "other services",
};

/** The BEA source, for links. */
export const BEA_RPP_URL = "https://www.bea.gov/data/prices-inflation/regional-price-parities-state-and-metro-area";

const byId = new Map(LOCATIONS.map((l) => [l.id, l]));

/** A known location id, else "us" (the U.S. average). */
export function sanitizeLocationId(x: unknown): string {
  if (typeof x !== "string") return US;
  const id = x.trim().toLowerCase();
  return byId.has(id) ? id : US;
}

/** The location for an id (null: the U.S. average). */
export const findLocation = (id: string | null | undefined): LocationDef | null => (id ? (byId.get(id.trim().toLowerCase()) ?? null) : null);

export type LocalMethod =
  | { kind: "area"; fallback: RppCategory }
  | { kind: "rpp"; category: RppCategory }
  | { kind: "derived"; weights: Record<string, number> }
  | { kind: "national"; reason: string };

/** Same quantities as worker/src/data/items.ts (GROCERY_BAG, HOUSEHOLD_BASKET); keep in step. */
export const GROCERY_BAG: Record<string, number> = { eggs: 1, milk: 1, "ground-beef": 1, chicken: 1, bread: 1, bananas: 1 };
export const HOUSEHOLD_BASKET: Record<string, number> = { rent: 1, "grocery-bag": 4, gasoline: 50, electricity: 899, netflix: 1 };

const SAME_PRICE = "Same list price nationwide (before sales tax), so no local adjustment.";
const MARKET = "A national or world market price: the same wherever you live.";

/** How each item is localized (slugs not listed: national, "no regional data"). */
export const LOCAL_METHODS: Record<string, LocalMethod> = {
  eggs: { kind: "area", fallback: "goods" },
  milk: { kind: "area", fallback: "goods" },
  "ground-beef": { kind: "area", fallback: "goods" },
  chicken: { kind: "area", fallback: "goods" },
  bread: { kind: "area", fallback: "goods" },
  bananas: { kind: "area", fallback: "goods" },
  coffee: { kind: "area", fallback: "goods" },
  gasoline: { kind: "area", fallback: "goods" },
  electricity: { kind: "area", fallback: "utilities" },
  rent: { kind: "rpp", category: "housing" },
  "cpi-basket": { kind: "rpp", category: "all" },
  beer: { kind: "rpp", category: "goods" },
  "new-car": { kind: "rpp", category: "goods" },
  "used-car": { kind: "rpp", category: "goods" },
  computers: { kind: "rpp", category: "goods" },
  smartphones: { kind: "rpp", category: "goods" },
  textbooks: { kind: "rpp", category: "goods" },
  childcare: { kind: "rpp", category: "other" },
  "college-tuition": { kind: "rpp", category: "other" },
  "medical-care": { kind: "rpp", category: "other" },
  "health-insurance": { kind: "rpp", category: "other" },
  "movie-tickets": { kind: "rpp", category: "other" },
  "grocery-bag": { kind: "derived", weights: GROCERY_BAG },
  "household-basket": { kind: "derived", weights: HOUSEHOLD_BASKET },
  "median-home": {
    kind: "national",
    reason: "National median new-home price: BEA's price parities cover rents, not home prices, so we don't guess a local one.",
  },
  "mortgage-payment": {
    kind: "national",
    reason: "Payment on the national median new home (no local home-price history back to 2015 here).",
  },
  "min-wage-hour": { kind: "national", reason: "The federal minimum wage; many states and cities set a higher one." },
  "median-income": { kind: "national", reason: "U.S. median household income (Census), not adjusted for location." },
  "big-mac": { kind: "national", reason: "The Economist publishes one U.S. average Big Mac price." },
  netflix: { kind: "national", reason: SAME_PRICE },
  spotify: { kind: "national", reason: SAME_PRICE },
  "youtube-premium": { kind: "national", reason: SAME_PRICE },
  "disney-plus": { kind: "national", reason: SAME_PRICE },
  "amazon-prime": { kind: "national", reason: SAME_PRICE },
  sp500: { kind: "national", reason: MARKET },
  gold: { kind: "national", reason: MARKET },
  "live-cattle": { kind: "national", reason: MARKET },
};

export const methodFor = (slug: string): LocalMethod => LOCAL_METHODS[slug] ?? { kind: "national", reason: "No regional data for this item." };

/** "YYYY-MM-01" -> value. */
export type MonthlySeries = Map<string, number>;

/** What localization needs from the database. */
export interface LocalData {
  /** slug -> month -> national USD. */
  national: Map<string, MonthlySeries>;
  /** slug -> BLS area code -> month -> USD. */
  area: Map<string, Map<string, MonthlySeries>>;
  /** month -> average BTC/USD close. */
  btc: MonthlySeries;
}

/** One RPP for a month: that year's, clamped to the years BEA has published. */
export function rppFor(loc: LocationDef, category: RppCategory, month: string): number {
  const year = Math.min(Math.max(Number(month.slice(0, 4)), RPP_YEARS[0]), RPP_YEARS[RPP_YEARS.length - 1]);
  return loc.rpp[category][RPP_YEARS.indexOf(year)];
}

export const latestRpp = (loc: LocationDef, category: RppCategory) => loc.rpp[category][RPP_YEARS.length - 1];

/**
 * Does an area series cover the national history? It must start no later
 * than the national series and have at least 90% of the national months from
 * there on (some metro series are only published every other month).
 */
export function covers(area: MonthlySeries | undefined, national: MonthlySeries | undefined): boolean {
  if (!area || !national || area.size === 0 || national.size === 0) return false;
  const nationalMonths = [...national.keys()].sort();
  const areaFirst = [...area.keys()].sort()[0];
  if (areaFirst > nationalMonths[0]) return false;
  const present = nationalMonths.filter((m) => area.has(m)).length;
  return present >= 0.9 * nationalMonths.length;
}

/** How an item's local price was made, for the note on the page. */
export interface LocalInfo {
  kind: "area" | "rpp" | "derived" | "national";
  /** True for RPP-based numbers (and sums that include one). */
  estimate: boolean;
  /** One sentence for the page. */
  note: string;
  /** Short label for tables: "BLS West", "BLS metro price", "Estimate (BEA)", "U.S. price". */
  label: string;
  /** "area": the BLS area code used ("0400", "S49B"). */
  area?: string;
}

const pct = (rpp: number) => `${rpp >= 100 ? "+" : ""}${(rpp - 100).toFixed(1)}%`;

/** The local monthly USD series of one item (empty if the national one is), with how it was made. */
export function localSeries(slug: string, loc: LocationDef, data: LocalData, depth = 0): { values: MonthlySeries; info: LocalInfo } {
  const national = data.national.get(slug) ?? new Map<string, number>();
  const method = methodFor(slug);
  const place = loc.kind === "metro" ? `the ${loc.name}` : loc.name;

  const rpp = (category: RppCategory, why: string): { values: MonthlySeries; info: LocalInfo } => {
    const values = new Map<string, number>();
    for (const [m, v] of national) values.set(m, (v * rppFor(loc, category, m)) / 100);
    const last = latestRpp(loc, category);
    return {
      values,
      info: {
        kind: "rpp",
        estimate: true,
        label: "Estimate (BEA)",
        note:
          `${why}Estimate: the U.S. price × BEA's regional price parity for ${RPP_LABELS[category]} in ${place} ` +
          `(${last.toFixed(1)} in ${RPP_YEARS[RPP_YEARS.length - 1]}, i.e. ${pct(last)} vs the U.S. average), ` +
          `applied year by year since 2015 (the ${RPP_YEARS[RPP_YEARS.length - 1]} parity for later months).`,
      },
    };
  };

  switch (method.kind) {
    case "national":
      return { values: national, info: { kind: "national", estimate: false, label: "U.S. price", note: method.reason } };
    case "rpp":
      return rpp(method.category, "");
    case "area": {
      const areas = data.area.get(slug);
      const regionName = REGION_NAMES[loc.region];
      const metro = loc.blsArea ? areas?.get(loc.blsArea) : undefined;
      if (metro && covers(metro, national)) {
        return {
          values: metro,
          info: { kind: "area", estimate: false, area: loc.blsArea, label: "BLS metro price", note: `BLS average price for the ${loc.name} area, measured there every month.` },
        };
      }
      const region = areas?.get(loc.region);
      if (region && covers(region, national)) {
        const metroNote = loc.blsArea && metro?.size ? " (BLS's own series for this metro doesn't go back to 2015)" : "";
        return {
          values: region,
          info: {
            kind: "area",
            estimate: false,
            area: loc.region,
            label: `BLS ${regionName}`,
            note: `BLS average price for the ${regionName} region, which includes ${place}${metroNote}. BLS doesn't publish this price by state.`,
          },
        };
      }
      return rpp(method.fallback, `BLS's regional series for this item isn't available back to 2015. `);
    }
    case "derived": {
      if (depth > 3) return { values: national, info: { kind: "national", estimate: false, label: "U.S. price", note: "" } };
      const parts = Object.keys(method.weights).map((s) => ({ slug: s, ...localSeries(s, loc, data, depth + 1) }));
      const months = [...national.keys()];
      const values = new Map<string, number>();
      for (const m of months) {
        let total = 0;
        let complete = true;
        for (const p of parts) {
          const v = p.values.get(m);
          if (v === undefined) {
            complete = false;
            break;
          }
          total += method.weights[p.slug] * v;
        }
        if (complete) values.set(m, Math.round(total * 100) / 100);
      }
      const estimate = parts.some((p) => p.info.estimate);
      return {
        values,
        info: {
          kind: "derived",
          estimate,
          label: estimate ? "Local parts (some est.)" : "Local parts",
          note: `The same quantities as nationally, priced with each part's local price (${parts
            .map((p) => `${p.slug.replace(/-/g, " ")}: ${p.info.label}`)
            .join("; ")}).`,
        },
      };
    }
  }
}

/** The national figures of an item, kept next to the local ones. */
export interface NationalValues {
  month: string | null;
  usd: number | null;
  sats: number | null;
  changeStartSats: number | null;
  changeStartUsd: number | null;
}

/** An item as seen from a location: the usual fields are LOCAL, `national` keeps the U.S. figures. */
export type LocalizedGoods = GoodsLatest & { national?: NationalValues; local?: LocalInfo };

const shiftYears = (month: string, years: number) => `${Number(month.slice(0, 4)) - years}${month.slice(4)}`;

/** Latest / first values and changes of a monthly USD series, like getGoodsLatest does in SQL. */
export function summarize(values: MonthlySeries, btc: MonthlySeries, from?: string) {
  const months = [...values.keys()].filter((m) => btc.has(m) && (!from || m >= from)).sort();
  if (months.length === 0) return null;
  const sats = (m: string) => (values.get(m)! / btc.get(m)!) * 1e8;
  const last = months[months.length - 1];
  const first = months[0];
  const ratio = (a: number | undefined, b: number | undefined) => (a !== undefined && b !== undefined && b !== 0 ? a / b - 1 : null);
  const ago = (years: number) => {
    const m = shiftYears(last, years);
    return values.has(m) && btc.has(m) ? m : null;
  };
  const change = (years: number, unit: "sats" | "usd") => {
    const m = ago(years);
    if (!m) return null;
    return unit === "sats" ? ratio(sats(last), sats(m)) : ratio(values.get(last), values.get(m));
  };
  return {
    month: last,
    usd: values.get(last)!,
    sats: sats(last),
    btcUsd: btc.get(last)!,
    change1ySats: change(1, "sats"),
    change5ySats: change(5, "sats"),
    change10ySats: change(10, "sats"),
    change1yUsd: change(1, "usd"),
    change5yUsd: change(5, "usd"),
    change10yUsd: change(10, "usd"),
    firstMonth: first,
    firstUsd: values.get(first)!,
    firstSats: sats(first),
    changeStartSats: first < last ? ratio(sats(last), sats(first)) : null,
    changeStartUsd: first < last ? ratio(values.get(last), values.get(first)) : null,
  };
}

/**
 * Items as seen from `loc` (null: the U.S. average, returned unchanged).
 * `from` ("YYYY-MM-01") is the chosen start month: "first" values and "since" changes use the first month at or after it.
 */
export function localizeItems(items: GoodsLatest[], loc: LocationDef | null, data: LocalData, from?: string): LocalizedGoods[] {
  if (!loc) return items;
  return items.map((item) => {
    const national: NationalValues = { month: item.month, usd: item.usd, sats: item.sats, changeStartSats: item.changeStartSats, changeStartUsd: item.changeStartUsd };
    if (item.sats === null) return { ...item, national };
    const { values, info } = localSeries(item.slug, loc, data);
    if (info.kind === "national") return { ...item, national, local: info };
    const s = summarize(values, data.btc, from);
    if (!s) return { ...item, national, local: info };
    return { ...item, ...s, national, local: info };
  });
}

/** Monthly chart points of an item's local series (oldest first), within `range`. */
export function localHistory(slug: string, loc: LocationDef, data: LocalData, range: "1y" | "5y" | "10y" | "all" | "from", from?: string) {
  const { values } = localSeries(slug, loc, data);
  const months = [...values.keys()].filter((m) => data.btc.has(m)).sort();
  if (months.length === 0) return [];
  const years = { "1y": 1, "5y": 5, "10y": 10, all: 100, from: 100 }[range];
  const start = shiftYears(months[months.length - 1], years);
  return months
    .filter((m) => m >= start && (range !== "from" || !from || m >= from))
    .map((m) => ({ time: Date.parse(`${m}T00:00:00Z`) / 1000, usd: values.get(m)!, sats: (values.get(m)! / data.btc.get(m)!) * 1e8 }));
}

/** Every slug a set of items needs national series for (derived parts included). */
export function neededSlugs(slugs: string[]): string[] {
  const out = new Set<string>();
  const add = (s: string) => {
    if (out.has(s)) return;
    out.add(s);
    const m = methodFor(s);
    if (m.kind === "derived") Object.keys(m.weights).forEach(add);
  };
  slugs.forEach(add);
  return [...out];
}

/** The BLS series behind an "area" price: APU0000708111 + "0400" -> APU0400708111. */
export const areaSeriesId = (nationalId: string, area: string) => `APU${area}${nationalId.slice(7)}`;

/** The BLS area codes a location may use. */
export const areaCodes = (loc: LocationDef) => [loc.region, ...(loc.blsArea ? [loc.blsArea] : [])];

/** Locations for the picker: U.S. average, states, metros (alphabetical within each). */
export function locationGroups(): LocationGroup[] {
  const sort = (a: LocationDef, b: LocationDef) => a.name.localeCompare(b.name);
  return [
    { label: "", options: [{ id: US, name: "U.S. average" }] },
    { label: "States", options: LOCATIONS.filter((l) => l.kind === "state").sort(sort).map((l) => ({ id: l.id, name: l.name })) },
    { label: "Metro areas", options: LOCATIONS.filter((l) => l.kind === "metro").sort(sort).map((l) => ({ id: l.id, name: l.name })) },
  ];
}
