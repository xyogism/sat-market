/**
 * FRED (Federal Reserve Bank of St. Louis) series through the public CSV
 * download that the website's "Download" button uses. No API key needed:
 *
 *   GET https://fred.stlouisfed.org/graph/fredgraph.csv?id=MSPUS&cosd=2015-01-01
 *       [&fq=Monthly&fam=avg]   <- let FRED aggregate (e.g. weekly -> monthly average)
 *
 *   observation_date,MSPUS
 *   2015-01-01,294000
 *   2015-04-01,289200
 *
 * Quirks: missing observations are "." (or empty); dates are the START of
 * each period (2015-04-01 = Q2 2015 for a quarterly series). One request per
 * series returns its whole history since `cosd`.
 *
 * Series we use (https://fred.stlouisfed.org/series/<ID>):
 *   MSPUS          median sales price of houses sold (new homes, Census/HUD), quarterly
 *   MORTGAGE30US   Freddie Mac 30-year fixed mortgage rate (%), weekly -> monthly average
 *   MEHOINUSA646N  median household income, current dollars (Census CPS), annual
 *   FEDMINNFRWG    federal minimum hourly wage (DOL), monthly
 *   SP500          S&P 500 (S&P Dow Jones Indices), daily -> monthly average; last 10 years only
 */
import { fetchText } from "../util";

const URL = "https://fred.stlouisfed.org/graph/fredgraph.csv";

export interface DatedValue {
  /** "YYYY-MM-DD", the start of the period. */
  date: string;
  value: number;
}

/** Parse FRED's two-column CSV. Skips the header and missing values. */
export function parseFredCsv(csv: string): DatedValue[] {
  const out: DatedValue[] = [];
  for (const line of csv.trim().split(/\r?\n/).slice(1)) {
    const [date, raw] = line.split(",");
    const value = Number(raw);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || raw === undefined || raw.trim() === "" || raw.trim() === "." || !Number.isFinite(value)) continue;
    out.push({ date, value });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** One series since `from` ("YYYY-MM-DD"). `monthlyAverage` asks FRED to average daily/weekly data per month. */
export async function fredSeries(id: string, from: string, opts: { monthlyAverage?: boolean } = {}): Promise<DatedValue[]> {
  const params = new URLSearchParams({ id, cosd: from });
  if (opts.monthlyAverage) {
    params.set("fq", "Monthly");
    params.set("fam", "avg");
  }
  return parseFredCsv(await fetchText(`${URL}?${params}`));
}
