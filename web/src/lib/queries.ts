/**
 * All SQL used by the web app lives here, so pages and API routes stay small.
 *
 * Reminder of the schema (see db/init.sql):
 *   bars_1m / bars_1d            USD candles (BTC)
 *   consumer_items               everyday things we price (eggs, Netflix, ...)
 *   consumer_prices_sats         view: one row per item per month, in USD and
 *                                sats (at that month's average BTC price)
 *   curated_prices               researched subscription price changes + sources
 *   bls_annual                   yearly BLS values (CE income/spending, CPS median
 *                                earnings) behind the calculator's income presets
 */
import "server-only";
import { type BtcPrices, HORIZONS } from "./convert";
import { query } from "./db";
import type { GoodsLatest, GoodsRange, PriceChange } from "./goods";
import type { DailyClose } from "./standard/types";

export interface HistoryPoint {
  /** Unix timestamp in seconds (what the chart library wants). */
  time: number;
  usd: number;
  sats: number;
}

/** The newest BTC/USD price we have (1-minute bars, else daily), or null on an empty database. */
export async function getLatestBtcUsd(): Promise<{ usd: number; asOf: string } | null> {
  const rows = await query<{ close: number; ts: Date }>(
    `SELECT close, ts FROM (
       (SELECT close, ts FROM bars_1m WHERE ticker = 'BTC' ORDER BY ts DESC LIMIT 1)
       UNION ALL
       (SELECT close, ts FROM bars_1d WHERE ticker = 'BTC' ORDER BY ts DESC LIMIT 1)
     ) latest ORDER BY ts DESC LIMIT 1`,
  );
  const r = rows[0];
  return r ? { usd: r.close, asOf: r.ts.toISOString() } : null;
}

/**
 * BTC prices for the dollars -> sats converter: the latest price, plus the
 * daily close nearest to 1, 2 and 5 years ago (see HORIZONS in lib/convert.ts).
 * Returns null if we have no BTC price at all (empty database).
 *
 * "Nearest" means the daily bar whose CLOSE is closest to the target time,
 * within 7 days in either direction. A daily bar stamped `ts` (midnight UTC)
 * closes at ts + 1 day, so "1 year ago" at 20:00 picks that day's own bar.
 * The 7-day tolerance covers a small gap at the edge of the backfill; a
 * horizon with no bar that close is simply left out of `history`.
 */
export async function getConverterPrices(): Promise<BtcPrices | null> {
  const [latest, past] = await Promise.all([
    getLatestBtcUsd(),
    // unnest() turns the two arrays into rows (label, years). For each row,
    // the LATERAL subquery picks the BTC daily bar closest to the target date.
    query<{ label: string; ts: Date; close: number }>(
      `SELECT h.label, b.ts, b.close
       FROM (
         SELECT label, years, now() - make_interval(years => years) AS target
         FROM unnest($1::text[], $2::int[]) AS t(label, years)
       ) h
       CROSS JOIN LATERAL (
         SELECT ts, close FROM bars_1d
         WHERE ticker = 'BTC'
           AND ts + interval '1 day' BETWEEN h.target - interval '7 days' AND h.target + interval '7 days'
         ORDER BY abs(extract(epoch FROM ts + interval '1 day' - h.target))
         LIMIT 1
       ) b
       ORDER BY h.years`,
      [HORIZONS.map((h) => h.label), HORIZONS.map((h) => h.years)],
    ),
  ]);
  if (!latest) return null;

  return {
    btcUsd: latest.usd,
    asOf: latest.asOf,
    history: past.map((p) => ({ label: p.label, date: p.ts.toISOString(), btcUsd: p.close })),
  };
}

/**
 * Every BTC daily close we have, oldest first, as compact [day, close] pairs:
 * `day` = days since 1970-01-01 UTC (the bar's midnight-UTC timestamp / 86400),
 * `close` rounded to cents. ~4,000 rows (2015 onwards), about 60 KB of JSON.
 * Used by the Bitcoin Standard calculator, which runs in the browser.
 *
 * The newest row is today's still-open candle, so its "close" is the latest price.
 */
export async function getBtcDailyCloses(): Promise<DailyClose[]> {
  const rows = await query<{ day: number; close: number }>(
    `SELECT (extract(epoch FROM ts) / 86400)::int AS day, round(close::numeric, 2)::float8 AS close
     FROM bars_1d WHERE ticker = 'BTC'
     ORDER BY ts`,
  );
  return rows.map((r) => [r.day, r.close]);
}

/**
 * Yearly BLS values the worker stored for the income presets (see
 * db/migrations/archive/003_income.sql). The page merges them over the committed
 * snapshot (lib/standard/income/snapshot.ts), so an empty table, or one that
 * doesn't exist yet (migration not applied), just means "snapshot only".
 */
export async function getBlsAnnual(): Promise<{ seriesId: string; year: number; value: number }[]> {
  try {
    return await query<{ seriesId: string; year: number; value: number }>(
      `SELECT series_id AS "seriesId", year, value FROM bls_annual ORDER BY series_id, year`,
    );
  } catch (err) {
    if ((err as { code?: string }).code === "42P01") return []; // undefined_table: 003 not applied yet
    throw err;
  }
}

// ---- Everyday consumer prices ------------------------------------------------

/**
 * Columns of consumer_items, renamed to camelCase. Dates go out as
 * "YYYY-MM-DD" text: the `pg` driver would otherwise turn a DATE into a JS
 * Date at local midnight, which can shift it by a day.
 */
const ITEM_COLUMNS = `
  i.slug, i.name, i.category, i.unit, i.kind, i.source,
  i.series_id AS "seriesId", i.source_url AS "sourceUrl", i.description,
  to_char(i.base_month, 'YYYY-MM-DD') AS "baseMonth", i.base_usd AS "baseUsd",
  i.base_source_url AS "baseSourceUrl",
  to_jsonb(i) ->> 'history_note' AS "historyNote",
  coalesce(to_jsonb(i) ->> 'frequency', 'monthly') AS "frequency"`;
// (to_jsonb: history_note / frequency come with migration 007, which the worker
// applies on start; reading them this way keeps the page working before that.)

/**
 * Every item with its newest monthly value, plus the change versus the SAME
 * month 1, 5 and 10 years earlier (null if that month is missing, e.g. BLS
 * skipped October 2025) and versus its first month at or after `from` (a
 * "YYYY-MM-01" date; default: the item's very first month, July 2015 or later
 * for items that start later). An item whose data starts after `from` simply
 * uses its own first month. Pass `slug` to get just one item.
 */
export async function getGoodsLatest(slug?: string, from?: string): Promise<GoodsLatest[]> {
  // DISTINCT ON (slug) ... ORDER BY slug, month DESC keeps the newest row per item (ASC: the oldest).
  return query<GoodsLatest>(
    `WITH latest AS (
       SELECT DISTINCT ON (slug) slug, month, value_usd, value_sats, btc_usd
       FROM consumer_prices_sats
       WHERE $1::text IS NULL OR slug = $1
       ORDER BY slug, month DESC
     ), first AS (
       SELECT DISTINCT ON (slug) slug, month, value_usd, value_sats
       FROM consumer_prices_sats
       WHERE ($1::text IS NULL OR slug = $1) AND ($2::date IS NULL OR month >= $2::date)
       ORDER BY slug, month ASC
     )
     SELECT ${ITEM_COLUMNS},
            to_char(l.month, 'YYYY-MM-DD')    AS month,
            l.value_usd                       AS usd,
            l.value_sats                      AS sats,
            l.btc_usd                         AS "btcUsd",
            l.value_sats / y1.value_sats - 1  AS "change1ySats",
            l.value_sats / y5.value_sats - 1  AS "change5ySats",
            l.value_sats / y10.value_sats - 1 AS "change10ySats",
            l.value_usd  / y1.value_usd  - 1  AS "change1yUsd",
            l.value_usd  / y5.value_usd  - 1  AS "change5yUsd",
            l.value_usd  / y10.value_usd - 1  AS "change10yUsd",
            to_char(f.month, 'YYYY-MM-DD')    AS "firstMonth",
            f.value_usd                       AS "firstUsd",
            f.value_sats                      AS "firstSats",
            CASE WHEN f.month < l.month AND f.value_sats <> 0 THEN l.value_sats / f.value_sats - 1 END AS "changeStartSats",
            CASE WHEN f.month < l.month THEN l.value_usd  / f.value_usd  - 1 END AS "changeStartUsd"
     FROM consumer_items i
     LEFT JOIN latest l ON l.slug = i.slug
     LEFT JOIN first f ON f.slug = i.slug
     LEFT JOIN consumer_prices_sats y1  ON y1.slug  = i.slug AND y1.month  = (l.month - interval '1 year')::date
     LEFT JOIN consumer_prices_sats y5  ON y5.slug  = i.slug AND y5.month  = (l.month - interval '5 years')::date
     LEFT JOIN consumer_prices_sats y10 ON y10.slug = i.slug AND y10.month = (l.month - interval '10 years')::date
     WHERE $1::text IS NULL OR i.slug = $1
     ORDER BY i.sort_order`,
    [slug ?? null, from ?? null],
  );
}

/**
 * The S&P 500 index, one value per month (FRED, July 2015 on), as [first day of
 * the month (days since 1970-01-01 UTC), index level]. The stock side of the
 * calculator's "conventional advice" benchmark (lib/standard/benchmark.ts).
 */
export async function getSp500Monthly(): Promise<[number, number][]> {
  const rows = await query<{ day: number; value: number }>(
    `SELECT (extract(epoch FROM month) / 86400)::int AS day, value::float8 AS value
     FROM consumer_prices WHERE slug = 'sp500' ORDER BY month`,
  );
  return rows.map((r) => [r.day, r.value]);
}

/** One item (null if there's no such slug). */
export async function getGoodsItem(slug: string, from?: string): Promise<GoodsLatest | null> {
  return (await getGoodsLatest(slug, from))[0] ?? null;
}

/**
 * Monthly history of one item for a chart, oldest first. `time` is the first
 * day of the month as a unix timestamp in seconds. Range "from" starts at the
 * chosen month `from` ("YYYY-MM-01"; without it: the whole history).
 */
export async function getGoodsHistory(slug: string, range: GoodsRange, from?: string): Promise<HistoryPoint[]> {
  const window = { "1y": "1 year", "5y": "5 years", "10y": "10 years", all: "100 years", from: "100 years" }[range];
  return query<HistoryPoint>(
    `SELECT extract(epoch FROM month)::int AS time, value_usd AS usd, value_sats AS sats
     FROM consumer_prices_sats
     WHERE slug = $1
       AND month >= (SELECT max(month) FROM consumer_prices_sats WHERE slug = $1) - $2::interval
       AND ($3::date IS NULL OR month >= $3::date)
     ORDER BY month`,
    [slug, window, range === "from" ? (from ?? null) : null],
  );
}

/** Researched price changes of a curated item (empty for BLS/USDA items). */
export async function getPriceChanges(slug: string): Promise<PriceChange[]> {
  return query<PriceChange>(
    `SELECT to_char(effective_date, 'YYYY-MM-DD') AS "effectiveDate", price_usd AS "priceUsd",
            source_name AS "sourceName", source_url AS "sourceUrl", note
     FROM curated_prices WHERE slug = $1 ORDER BY effective_date`,
    [slug],
  );
}
