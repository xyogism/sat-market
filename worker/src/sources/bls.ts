/**
 * Monthly consumer prices (and yearly income figures, see blsAnnualSeries)
 * from the U.S. Bureau of Labor Statistics (BLS) Public Data API. Works
 * without a key; BLS_API_KEY raises the limits.
 *
 *   POST https://api.bls.gov/publicAPI/v2/timeseries/data/
 *        { "seriesid": ["APU0000708111", ...], "startyear": "2020", "endyear": "2026",
 *          "registrationkey": "..." }   <- optional
 *
 * Quirks worth knowing:
 *   - Limits without a key: 25 requests per day, up to 25 series and 10 years
 *     per request. With a (free) key: 500 requests, 50 series, 20 years. We ask
 *     for every series at once, split into as few requests as those limits
 *     allow (see yearWindows): the full July 2015 history is 1 request with a
 *     key, 2 without; the daily refresh (this year and last) is 1.
 *   - Each data point looks like { year: "2026", period: "M08", value: "2.272" }.
 *     Periods M01..M12 are months; M13 (annual average) and S01/S02
 *     (half-year averages) are skipped.
 *   - Missing months have value "-" (e.g. October 2025: BLS collected no data
 *     during the government shutdown). We skip them.
 *   - Errors come back as HTTP 200 with status "REQUEST_NOT_PROCESSED" and a
 *     human-readable `message` array (e.g. daily threshold reached).
 *   - Values can be revised by BLS for a few months; re-fetching the whole
 *     window every day and upserting picks revisions up for free.
 *
 * Series IDs, decoded:
 *   APU0000708111  AP = average price, U = not seasonally adjusted,
 *                  0000 = U.S. city average, 708111 = eggs, grade A, large, per doz.
 *   CUUR0000SA0    CU = CPI-U, U = not seasonally adjusted, R = monthly,
 *                  0000 = U.S. city average, SA0 = all items
 * Look any series up at https://data.bls.gov/timeseries/<ID>.
 */
import { config } from "../config";
import { fetchJson } from "../util";

const URL = "https://api.bls.gov/publicAPI/v2/timeseries/data/";

/** Per-request limits: [series, years]. */
export function blsLimits(hasKey: boolean): { series: number; years: number } {
  return hasKey ? { series: 50, years: 20 } : { series: 25, years: 10 };
}

/** [from, to] year windows of at most `size` years covering startYear..endYear, oldest first. */
export function yearWindows(startYear: number, endYear: number, size: number): [number, number][] {
  const out: [number, number][] = [];
  for (let from = startYear; from <= endYear; from += size) out.push([from, Math.min(from + size - 1, endYear)]);
  return out;
}

/** One monthly value. `month` is "YYYY-MM-01". */
export interface MonthlyValue {
  month: string;
  value: number;
}

interface BlsResponse {
  status: string; // "REQUEST_SUCCEEDED" | "REQUEST_NOT_PROCESSED" | ...
  message: string[];
  Results?: {
    series: {
      seriesID: string;
      data: { year: string; period: string; value: string }[];
    }[];
  };
}

type BlsSeries = NonNullable<BlsResponse["Results"]>["series"];

/** One API call. Throws on REQUEST_NOT_PROCESSED (e.g. daily threshold reached); logs the non-fatal notes. */
async function blsRequest(body: Record<string, unknown>, quiet = false): Promise<BlsSeries> {
  if (config.blsApiKey) body.registrationkey = config.blsApiKey; // sent in the body, never in a logged URL
  const data = await fetchJson<BlsResponse>(URL, { method: "POST", body: JSON.stringify(body) });
  if (data.status !== "REQUEST_SUCCEEDED") {
    throw new Error(`BLS API: ${data.status}: ${data.message.join(" ")}`);
  }
  // Non-fatal notes, e.g. "No Data Available for Series X Year: 2026".
  // `quiet` (many regional series, some of which don't exist): just a count.
  if (quiet && data.message.length > 3) console.warn(`  BLS: ${data.message.length} notes, e.g. ${data.message.slice(0, 2).join(" / ")}`);
  else for (const m of data.message) console.warn(`  BLS: ${m}`);
  return data.Results?.series ?? [];
}

/** One yearly value. */
export interface AnnualValue {
  year: number;
  value: number;
}

/** Yearly periods: A01 (annual series, e.g. CE), M13 / Q05 (annual average of a monthly / quarterly series, e.g. CPS). */
export const ANNUAL_PERIODS = new Set(["A01", "M13", "Q05"]);

/** The yearly values in one series' data points (months, quarters and "-" skipped), oldest first. */
export function annualValues(data: { year: string; period: string; value: string }[]): AnnualValue[] {
  const out: AnnualValue[] = [];
  for (const d of data) {
    if (!ANNUAL_PERIODS.has(d.period)) continue;
    const value = Number(d.value);
    const year = Number(d.year);
    if (!Number.isFinite(value) || !Number.isInteger(year)) continue;
    out.push({ year, value });
  }
  return out.sort((a, b) => a.year - b.year);
}

/**
 * Yearly values for several series between `startYear` and `endYear`
 * (inclusive), asking for annual averages (`annualaverage: true`) so
 * monthly/quarterly series come with their yearly figure. Splits the
 * request by the API's per-request limits (series and years).
 */
export async function blsAnnualSeries(seriesIds: string[], startYear: number, endYear: number): Promise<Map<string, AnnualValue[]>> {
  const limits = blsLimits(!!config.blsApiKey);
  const result = new Map<string, AnnualValue[]>(seriesIds.map((id) => [id, []]));
  for (let i = 0; i < seriesIds.length; i += limits.series) {
    const chunk = seriesIds.slice(i, i + limits.series);
    for (const [from, to] of yearWindows(startYear, endYear, limits.years)) {
      const series = await blsRequest({ seriesid: chunk, startyear: String(from), endyear: String(to), annualaverage: true });
      for (const s of series) result.get(s.seriesID)?.push(...annualValues(s.data));
    }
  }
  for (const values of result.values()) values.sort((a, b) => a.year - b.year);
  return result;
}

/** The monthly values in one series' data points (M01..M12; "-" = not published, skipped). Unsorted. */
export function monthlyValues(data: { year: string; period: string; value: string }[]): MonthlyValue[] {
  const out: MonthlyValue[] = [];
  for (const d of data) {
    if (!/^M(0[1-9]|1[0-2])$/.test(d.period)) continue; // months only
    const text = d.value.trim();
    const value = Number(text);
    if (text === "" || !Number.isFinite(value)) continue; // "-" = not published
    out.push({ month: `${d.year}-${d.period.slice(1)}-01`, value });
  }
  return out;
}

/**
 * Fetch monthly values for several series between `startYear` and
 * `endYear` (inclusive). Returns a map: series id -> values, oldest first.
 */
export async function blsMonthlySeries(
  seriesIds: string[],
  startYear: number,
  endYear: number,
  opts: { quiet?: boolean } = {},
): Promise<Map<string, MonthlyValue[]>> {
  const limits = blsLimits(!!config.blsApiKey);
  const result = new Map<string, MonthlyValue[]>(seriesIds.map((id) => [id, []]));

  for (let i = 0; i < seriesIds.length; i += limits.series) {
    const chunk = seriesIds.slice(i, i + limits.series);
    for (const [from, to] of yearWindows(startYear, endYear, limits.years)) {
      for (const series of await blsRequest({ seriesid: chunk, startyear: String(from), endyear: String(to) }, opts.quiet)) {
        result.get(series.seriesID)?.push(...monthlyValues(series.data));
      }
    }
  }

  // BLS returns newest first; sort oldest first ("YYYY-MM-01" sorts as text).
  for (const values of result.values()) values.sort((a, b) => a.month.localeCompare(b.month));
  return result;
}
