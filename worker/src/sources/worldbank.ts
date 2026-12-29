/**
 * Monthly gold prices from the World Bank's Commodity Price Data ("Pink
 * Sheet"), published at the start of every month:
 *   https://www.worldbank.org/en/research/commodity-markets
 *
 * The data is an Excel workbook (CMO-Historical-Data-Monthly.xlsx) whose URL
 * changes with each release, so we read the landing page to find the
 * current link, then download the workbook (~0.8 MB). Sheet "Monthly
 * Prices": row 5 has the commodity names ("Gold ($/troy oz)" lives there),
 * data rows start with a period like "2015M07". Two requests, at most once a
 * week (see src/goods.ts).
 */
import * as XLSX from "xlsx";
import type { MonthlyValue } from "./bls";
import { fetchBytes, fetchText } from "../util";

const LANDING = "https://www.worldbank.org/en/research/commodity-markets";

/** The current workbook URL on the landing page. */
export function findPinkSheetUrl(html: string): string | null {
  return html.match(/https:\/\/[^"'\s]*CMO-Historical-Data-Monthly\.xlsx/)?.[0] ?? null;
}

/** One column of the "Monthly Prices" sheet, by header prefix, as monthly values since `fromMonth`. */
export function pinkSheetColumn(rows: unknown[][], headerPrefix: string, fromMonth: string): MonthlyValue[] {
  const headerRow = rows.find((r) => r.some((c) => typeof c === "string" && c.startsWith(headerPrefix)));
  if (!headerRow) throw new Error(`Pink Sheet: no "${headerPrefix}" column`);
  const col = headerRow.findIndex((c) => typeof c === "string" && c.startsWith(headerPrefix));
  const out: MonthlyValue[] = [];
  for (const r of rows) {
    const m = typeof r[0] === "string" ? /^(\d{4})M(\d{2})$/.exec(r[0]) : null;
    const value = r[col];
    if (!m || typeof value !== "number" || !Number.isFinite(value)) continue;
    const month = `${m[1]}-${m[2]}-01`;
    if (month >= fromMonth) out.push({ month, value });
  }
  return out.sort((a, b) => a.month.localeCompare(b.month));
}

/** Monthly average gold price ($ per troy ounce) since `fromMonth`. */
export async function worldBankGoldMonthly(fromMonth: string): Promise<MonthlyValue[]> {
  const url = findPinkSheetUrl(await fetchText(LANDING, { headers: { "User-Agent": "Mozilla/5.0 (compatible; satmarket)" } }));
  if (!url) throw new Error("Pink Sheet: workbook link not found on the landing page");
  const wb = XLSX.read(await fetchBytes(url), { type: "array" });
  const sheet = wb.Sheets["Monthly Prices"];
  if (!sheet) throw new Error("Pink Sheet: no 'Monthly Prices' sheet");
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1 });
  return pinkSheetColumn(rows, "Gold", fromMonth);
}
