/**
 * Live cattle prices from USDA's Agricultural Marketing Service (AMS),
 * Livestock Mandatory Reporting. Free and public, no key needed.
 *
 * Report LM_CT150, "5 Area Weekly Weighted Average Direct Slaughter Cattle"
 * (AMS report id 2477). Packers must report every purchase of fed cattle by
 * law; this weekly summary is the benchmark "cash cattle" price.
 *
 *   GET https://mpr.datamart.ams.usda.gov/services/v1.1/reports/2477/Detail
 *       ?q=report_date=01/01/2020:10/07/2026;class_description=STEER;...
 *
 * Quirks worth knowing:
 *   - Prices are dollars per hundredweight (cwt = 100 lb), here LIVE weight
 *     (the whole animal, before slaughter), FOB the feedlot.
 *   - Numbers are strings with thousands separators: "21,369", "219.80".
 *   - Dates are MM/DD/YYYY. A report dated Monday covers the PREVIOUS week's
 *     trades (Monday to Sunday).
 *   - One request returns all weeks of a multi-year range (~350 rows for
 *     6+ years after filtering), so one request a day is plenty.
 *
 * We turn weeks into months ourselves: each weekly report is assigned to the
 * month of the Thursday in the middle of the week it covers, and a month's
 * price is the head-count-weighted average of its weekly prices (= the
 * average price paid per cwt across all cattle sold that month). Months are
 * only kept once the data has moved past them, so a half-finished month never
 * shows up as if it were complete.
 */
import type { MonthlyValue } from "./bls";
import { DAY, fetchJson } from "../util";

const URL = "https://mpr.datamart.ams.usda.gov/services/v1.1/reports/2477/Detail";

/** Steers (castrated males, the bulk of fed cattle), live weight, all grades. */
const FILTER = "class_description=STEER;selling_basis_description=LIVE FOB;grade_description=Total all grades";

interface UsdaResponse {
  results?: { report_date: string; head_count: string | null; weighted_avg_price: string | null }[];
}

/** "21,369" -> 21369, null/"" -> NaN */
const num = (s: string | null) => Number((s ?? "").replace(/,/g, "") || NaN);

/** Date -> "MM/DD/YYYY" (the format the AMS API expects). */
const usDate = (d: Date) =>
  `${String(d.getUTCMonth() + 1).padStart(2, "0")}/${String(d.getUTCDate()).padStart(2, "0")}/${d.getUTCFullYear()}`;

/**
 * Monthly average live cattle price ($ per 100 lb) from the month of `from`
 * until now, oldest first. Asks for a week more so the first month is complete.
 */
export async function usdaLiveCattleMonthly(from: Date): Promise<MonthlyValue[]> {
  const firstMonth = `${from.toISOString().slice(0, 7)}-01`;
  const q = `report_date=${usDate(new Date(Date.parse(firstMonth) - 7 * DAY))}:${usDate(new Date())};${FILTER}`;
  const data = await fetchJson<UsdaResponse>(`${URL}?q=${encodeURIComponent(q)}`);

  // Sum up price * head and head per month.
  const months = new Map<string, { dollars: number; head: number }>();
  for (const r of data.results ?? []) {
    const price = num(r.weighted_avg_price);
    const head = num(r.head_count);
    if (!Number.isFinite(price) || !Number.isFinite(head) || head <= 0) continue;

    const [mm, dd, yyyy] = r.report_date.split("/").map(Number);
    const reportDate = Date.UTC(yyyy, mm - 1, dd);
    const midWeek = new Date(reportDate - 4 * DAY); // Thursday of the week covered
    const month = `${midWeek.toISOString().slice(0, 7)}-01`;

    const m = months.get(month) ?? { dollars: 0, head: 0 };
    m.dollars += price * head;
    m.head += head;
    months.set(month, m);
  }

  // Drop the newest month: it's still in progress (see the comment at the top).
  const sorted = [...months.keys()].sort().filter((m) => m >= firstMonth);
  sorted.pop();
  return sorted.map((month) => {
    const m = months.get(month)!;
    return { month, value: Math.round((m.dollars / m.head) * 100) / 100 };
  });
}
