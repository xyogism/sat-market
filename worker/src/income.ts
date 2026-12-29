/**
 * Yearly BLS income data for the Bitcoin Standard calculator's "Start from a
 * typical American" presets: "make sure `bls_annual` holds every series in
 * src/data/income.ts". Used by the refresh loop (index.ts, checked hourly
 * with the everyday prices) and by `npm run backfill -- income`.
 *
 * The data is yearly (CE: each September or so; CPS annual averages: each
 * January), so a fetch at most every 30 days is plenty. After a failure
 * (e.g. the no-key daily limit of 25 requests, shared with the everyday
 * prices) we wait a day before trying again, so failures can't eat the
 * quota. Both times are kept in worker_state, so restarts don't refetch.
 *
 * Cost: 58 series = 3 requests per 10-year window without a key (25 series
 * each), 2 with a key (50 series, 20 years). The first fill covers 2015 to
 * now (2 windows without a key = 6 requests); later fetches only the last 3
 * years (new year + revisions = 3 requests).
 *
 * The web works without any of this (it ships a snapshot of the same series
 * and merges these rows over it), so a missing table (migration 003 not
 * applied) is logged once per check and otherwise ignored.
 */
import { config } from "./config";
import { countBlsAnnual, getWorkerState, setWorkerState, upsertBlsAnnual } from "./db";
import { INCOME_FIRST_YEAR, INCOME_SERIES } from "./data/income";
import { blsAnnualSeries } from "./sources/bls";

const DAY_MS = 86_400_000;
export const INCOME_REFRESH_DAYS = 30;
export const INCOME_RETRY_DAYS = 1;
const RECENT_YEARS = 3;

const SUCCESS_KEY = "income.last_success";
const ATTEMPT_KEY = "income.last_attempt";

/** Whether a fetch is due, given the last success / attempt times (ms, or null). */
export function incomeFetchDue(now: number, lastSuccess: number | null, lastAttempt: number | null): boolean {
  if (lastSuccess !== null && now - lastSuccess < INCOME_REFRESH_DAYS * DAY_MS) return false;
  if (lastAttempt !== null && (lastSuccess === null || lastAttempt > lastSuccess) && now - lastAttempt < INCOME_RETRY_DAYS * DAY_MS) {
    return false; // failed recently: wait a day
  }
  return true;
}

/** Years to ask for: everything from 2015 on the first fill, else the last few. */
export function incomeYearsToFetch(currentYear: number, stored: number): [number, number] {
  return [stored === 0 ? INCOME_FIRST_YEAR : currentYear - RECENT_YEARS + 1, currentYear];
}

export async function syncIncome(opts: { force?: boolean } = {}): Promise<void> {
  const now = Date.now();
  const time = async (key: string) => {
    const v = await getWorkerState(key);
    return v ? Date.parse(v) : null;
  };
  if (!opts.force && !incomeFetchDue(now, await time(SUCCESS_KEY), await time(ATTEMPT_KEY))) return;

  let stored: number;
  try {
    stored = await countBlsAnnual();
  } catch (err) {
    if ((err as { code?: string }).code === "42P01") {
      console.warn("  income: table bls_annual missing, apply db/init.sql (bls_annual) (the web uses its snapshot meanwhile)");
      return;
    }
    throw err;
  }

  await setWorkerState(ATTEMPT_KEY, new Date(now).toISOString());
  const [from, to] = incomeYearsToFetch(new Date(now).getUTCFullYear(), stored);
  const data = await blsAnnualSeries(INCOME_SERIES, from, to);
  const rows = [...data].flatMap(([seriesId, values]) => values.map((v) => ({ seriesId, ...v })));
  const written = await upsertBlsAnnual(rows);
  await setWorkerState(SUCCESS_KEY, new Date().toISOString());
  const empty = [...data].filter(([, v]) => v.length === 0).map(([id]) => id);
  console.log(
    `  income: ${written} yearly values for ${INCOME_SERIES.length - empty.length}/${INCOME_SERIES.length} series, ${from}-${to}` +
      `${config.blsApiKey ? "" : " (no BLS_API_KEY)"}${empty.length ? `; nothing for ${empty.join(", ")}` : ""}`,
  );
}
