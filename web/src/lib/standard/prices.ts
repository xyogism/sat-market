/**
 * Fast "what did BTC close at on day X?" lookups for the engine.
 *
 * The input is the compact list of daily closes the server sends
 * ([[day, close], ...], oldest first). We copy it into an array indexed by
 * `day - firstDay`, so each lookup is a single array read.
 *
 * Missing days (an exchange outage, say) are filled with the previous
 * day's close ("forward fill"): the last price anyone could have traded at.
 */
import type { Day } from "./days";
import type { DailyClose } from "./types";

export interface PriceLookup {
  firstDay: Day;
  lastDay: Day;
  /** BTC close (USD) on `day`. Throws outside [firstDay, lastDay]. */
  closeOn(day: Day): number;
}

export function createPriceLookup(closes: readonly DailyClose[]): PriceLookup {
  if (closes.length === 0) throw new Error("No BTC prices");
  const firstDay = closes[0][0];
  const lastDay = closes[closes.length - 1][0];

  const byDay = new Float64Array(lastDay - firstDay + 1); // all 0 = "missing" at first
  for (const [day, close] of closes) byDay[day - firstDay] = close;
  for (let i = 1; i < byDay.length; i++) {
    if (byDay[i] === 0) byDay[i] = byDay[i - 1]; // forward-fill gaps
  }

  return {
    firstDay,
    lastDay,
    closeOn(day) {
      if (day < firstDay || day > lastDay) throw new RangeError(`No BTC price for day ${day}`);
      return byDay[day - firstDay];
    },
  };
}
