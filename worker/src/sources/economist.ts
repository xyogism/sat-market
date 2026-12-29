/**
 * The Economist's Big Mac index, from its open dataset on GitHub (one CSV,
 * every country and survey since 2000; MIT licensed, no key):
 *   https://github.com/TheEconomist/big-mac-data  (output-data/big-mac-full-index.csv)
 *
 * Columns start with date,iso_a3,currency_code,name,local_price,... We keep
 * the U.S. rows' `local_price` (dollars). Surveys are in January and July
 * (a few dates are mid-month, e.g. 2019-07-09).
 */
import type { DatedValue } from "./fred";
import { fetchText } from "../util";

const URL = "https://raw.githubusercontent.com/TheEconomist/big-mac-data/master/output-data/big-mac-full-index.csv";

/** U.S. Big Mac prices from the CSV, oldest first. */
export function parseBigMacCsv(csv: string): DatedValue[] {
  const [header, ...lines] = csv.trim().split(/\r?\n/);
  const cols = header.split(",");
  const iDate = cols.indexOf("date");
  const iIso = cols.indexOf("iso_a3");
  const iPrice = cols.indexOf("local_price");
  if (iDate < 0 || iIso < 0 || iPrice < 0) throw new Error("Big Mac CSV: unexpected header");
  const out: DatedValue[] = [];
  for (const line of lines) {
    const c = line.split(",");
    if (c[iIso] !== "USA") continue;
    const value = Number(c[iPrice]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(c[iDate]) || !Number.isFinite(value) || value <= 0) continue;
    out.push({ date: c[iDate], value });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export async function bigMacUsPrices(): Promise<DatedValue[]> {
  return parseBigMacCsv(await fetchText(URL));
}
