/**
 * Calendar helpers for the Bitcoin Standard calculator.
 *
 * The engine counts time in whole UTC days: a `Day` is the number of days
 * since 1970-01-01 (so 18628 = 2021-01-01). Integers are easy to compare,
 * subtract ("held for 400 days") and use as array indexes, and they avoid
 * every time-zone and daylight-saving surprise of JavaScript Dates.
 *
 *   dayFromIso("2021-01-01")       -> 18628
 *   isoFromDay(18628)              -> "2021-01-01"
 *   addMonthsClamped(jan31, 1)     -> Feb 28 (or 29), never "March 3"
 */

/** Whole days since 1970-01-01 (UTC). */
export type Day = number;

export const SECONDS_PER_DAY = 86_400;
const MS_PER_DAY = SECONDS_PER_DAY * 1000;

/** UTC year/month/date of a day. `month` is 0-based (0 = January), like Date. */
export function ymd(day: Day): { year: number; month: number; date: number } {
  // Integer arithmetic instead of a Date object (the engine calls this twice per simulated day,
  // and the sensitivity grid runs hundreds of simulations): days -> civil date, proleptic
  // Gregorian, after Howard Hinnant's "civil_from_days". Same answers as Date for every day
  // (tested in days.test.ts); fractional days count as the day they fall in, like Date.
  const z = Math.floor(day) + 719_468; // shift the epoch to 0000-03-01
  const era = Math.floor(z / 146_097);
  const doe = z - era * 146_097; // day of the 400-year era, [0, 146096]
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36_524) - Math.floor(doe / 146_096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100)); // day of the March-based year
  const mp = Math.floor((5 * doy + 2) / 153); // March = 0
  const date = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 2 : mp - 10; // 0-based, January = 0
  return { year: yoe + era * 400 + (month <= 1 ? 1 : 0), month, date };
}

/** Day of a calendar date. Month overflow rolls over like Date.UTC (month 12 = next January). */
export function dayFromYmd(year: number, month: number, date: number): Day {
  return Math.round(Date.UTC(year, month, date) / MS_PER_DAY);
}

/** "2021-01-01" -> Day. Returns null for anything that isn't a real YYYY-MM-DD date. */
export function dayFromIso(iso: string): Day | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  const [year, month, date] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  const day = dayFromYmd(year, month, date);
  // Reject dates like 2021-02-31 that Date.UTC would silently roll over.
  const back = ymd(day);
  return back.year === year && back.month === month && back.date === date ? day : null;
}

/**
 * Patch 68: the household's time zone. Days stay UTC-numbered, but "today" is the user's calendar day (America/Chicago
 * unless SATMARKET_TZ says otherwise), so after 7 PM in Chicago the app no longer jumps to tomorrow.
 */
export const APP_TIME_ZONE = (typeof process !== "undefined" ? process.env?.SATMARKET_TZ : undefined) || "America/Chicago";

/** Today's date (YYYY-MM-DD) in a time zone (default: the app's). */
export function isoTodayIn(timeZone: string = APP_TIME_ZONE, now: number = Date.now()): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(now));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Today as a Day, in a time zone (default: the app's). */
export function dayTodayIn(timeZone: string = APP_TIME_ZONE, now: number = Date.now()): Day {
  return dayFromIso(isoTodayIn(timeZone, now)) ?? Math.floor(now / MS_PER_DAY);
}

/** Day -> "2021-01-01" */
export function isoFromDay(day: Day): string {
  return new Date(day * MS_PER_DAY).toISOString().slice(0, 10);
}

/** Number of days in a month (month is 0-based). Day 0 of the NEXT month = last day of this one. */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

/**
 * The same day-of-month as `anchor`, `months` months later, clamped to the
 * end of shorter months: Jan 31 + 1 month = Feb 28/29, + 2 months = Mar 31.
 * Always measured from the anchor (not step by step), so one short month
 * doesn't pull every later date back to the 28th.
 */
export function addMonthsClamped(anchor: Day, months: number): Day {
  const { year, month, date } = ymd(anchor);
  // Normalise e.g. month 13 -> next year's February before clamping.
  const first = ymd(dayFromYmd(year, month + months, 1));
  return dayFromYmd(first.year, first.month, Math.min(date, daysInMonth(first.year, first.month)));
}
