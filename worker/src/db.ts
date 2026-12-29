/**
 * Database access for the worker: a connection pool plus the few queries
 * we need (upsert bars, find what we already have, store consumer prices).
 */
import pg from "pg";
import { requireDatabaseUrl } from "./config";
import type { ItemDef } from "./data/items";
import type { PriceChange } from "./data/subscriptions";
import { TABLE, type Bar, type Timeframe } from "./types";

export const pool = new pg.Pool({
  connectionString: requireDatabaseUrl(),
  max: 3,
  connectionTimeoutMillis: 10_000, // fail with an error instead of hanging if the DB is unreachable
});

/** Make sure a row exists in `assets` (bars have a foreign key to it). */
export async function ensureAsset(ticker: string, name = ticker, type = "crypto"): Promise<void> {
  await pool.query(
    `INSERT INTO assets (ticker, name, type) VALUES ($1, $2, $3)
     ON CONFLICT (ticker) DO NOTHING`,
    [ticker, name, type],
  );
}

/**
 * Insert bars, or update them if a bar with the same (ticker, ts) already
 * exists. This "upsert" is what makes every fetch idempotent: you can re-run
 * a backfill as often as you like without creating duplicates.
 *
 * Rows are sent in batches of 1,000 (one multi-row INSERT per batch), which
 * is much faster than one INSERT per bar.
 */
export async function upsertBars(timeframe: Timeframe, bars: Bar[]): Promise<number> {
  const table = TABLE[timeframe];
  const BATCH = 1000;
  for (let i = 0; i < bars.length; i += BATCH) {
    const batch = bars.slice(i, i + BATCH);
    const values: unknown[] = [];
    const rows = batch.map((b, j) => {
      values.push(b.ticker, b.ts, b.open, b.high, b.low, b.close, b.volume);
      const p = j * 7; // 7 columns per row -> ($1..$7), ($8..$14), ...
      return `($${p + 1}, $${p + 2}, $${p + 3}, $${p + 4}, $${p + 5}, $${p + 6}, $${p + 7})`;
    });
    await pool.query(
      `INSERT INTO ${table} (ticker, ts, open, high, low, close, volume)
       VALUES ${rows.join(", ")}
       ON CONFLICT (ticker, ts) DO UPDATE SET
         open = EXCLUDED.open, high = EXCLUDED.high, low = EXCLUDED.low,
         close = EXCLUDED.close, volume = EXCLUDED.volume`,
      values,
    );
  }
  return bars.length;
}

/** Oldest and newest bar we already have for a ticker (null if none). */
export async function getStoredRange(
  timeframe: Timeframe,
  ticker: string,
): Promise<{ first: Date; last: Date } | null> {
  const { rows } = await pool.query<{ first: Date | null; last: Date | null }>(
    `SELECT min(ts) AS first, max(ts) AS last FROM ${TABLE[timeframe]} WHERE ticker = $1`,
    [ticker],
  );
  const { first, last } = rows[0];
  return first && last ? { first, last } : null;
}

// ---- Consumer prices (see db/migrations/archive/001_consumer.sql and src/goods.ts) ----

/**
 * Make `consumer_items` match the catalog in src/data/items.ts: insert or
 * update every item, and delete items that were removed from the catalog
 * (their prices go too, thanks to ON DELETE CASCADE).
 */
export async function syncConsumerItems(items: ItemDef[], baseMonth: string): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const [i, it] of items.entries()) {
      await client.query(
        `INSERT INTO consumer_items (slug, name, category, unit, kind, source, series_id, source_url,
                                     description, sort_order, base_month, base_usd, base_source_url,
                                     history_note, frequency)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
         ON CONFLICT (slug) DO UPDATE SET
           name = EXCLUDED.name, category = EXCLUDED.category, unit = EXCLUDED.unit,
           kind = EXCLUDED.kind, source = EXCLUDED.source, series_id = EXCLUDED.series_id,
           source_url = EXCLUDED.source_url, description = EXCLUDED.description,
           sort_order = EXCLUDED.sort_order, base_month = EXCLUDED.base_month,
           base_usd = EXCLUDED.base_usd, base_source_url = EXCLUDED.base_source_url,
           history_note = EXCLUDED.history_note, frequency = EXCLUDED.frequency`,
        [
          it.slug, it.name, it.category, it.unit, it.kind, it.source, it.seriesId ?? null,
          it.sourceUrl ?? null, it.description, i,
          it.kind === "index" ? (it.baseMonth ?? baseMonth) : null, it.baseUsd ?? null, it.baseSourceUrl ?? null,
          it.historyNote ?? null, it.frequency ?? "monthly",
        ],
      );
    }
    await client.query(`DELETE FROM consumer_items WHERE slug <> ALL($1)`, [items.map((it) => it.slug)]);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/**
 * The schema changes of db/migrations/archive/007_goods_history.sql, applied by the
 * worker itself on startup (every statement is IF NOT EXISTS, so this is a
 * no-op once applied). Existing installs then heal on the next worker start
 * without a manual step; applying 007 by hand does the same.
 */
export async function ensureGoodsSchema(): Promise<void> {
  await pool.query(`
    ALTER TABLE consumer_items ADD COLUMN IF NOT EXISTS history_note TEXT;
    ALTER TABLE consumer_items ADD COLUMN IF NOT EXISTS frequency TEXT NOT NULL DEFAULT 'monthly';
    CREATE TABLE IF NOT EXISTS consumer_prices_area (
        slug  TEXT             NOT NULL REFERENCES consumer_items (slug) ON DELETE CASCADE,
        area  TEXT             NOT NULL,                -- BLS area code: '0100'..'0400' regions, 'S49B' San Francisco...
        month DATE             NOT NULL CHECK (extract(day FROM month) = 1),
        value DOUBLE PRECISION NOT NULL,                -- dollars per unit (average prices only)
        PRIMARY KEY (slug, area, month)
    );`);
}

/** Upsert regional / metro average prices (consumer_prices_area). */
export async function upsertAreaPrices(slug: string, area: string, values: { month: string; value: number }[]): Promise<number> {
  if (values.length === 0) return 0;
  await pool.query(
    `INSERT INTO consumer_prices_area (slug, area, month, value)
     SELECT $1, $2, m, v FROM unnest($3::date[], $4::float8[]) AS t(m, v)
     ON CONFLICT (slug, area, month) DO UPDATE SET value = EXCLUDED.value`,
    [slug, area, values.map((v) => v.month), values.map((v) => v.value)],
  );
  return values.length;
}

/** USD value per month of some items (index items converted to dollars, see consumer_prices_sats). */
export async function getConsumerUsd(slugs: string[]): Promise<Map<string, Map<string, number>>> {
  const { rows } = await pool.query<{ slug: string; month: string; usd: number }>(
    `SELECT p.slug, to_char(p.month, 'YYYY-MM-DD') AS month,
            CASE WHEN i.kind = 'index'
                 THEN i.base_usd * p.value / (SELECT b.value FROM consumer_prices b WHERE b.slug = p.slug AND b.month = i.base_month)
                 ELSE p.value END AS usd
     FROM consumer_prices p JOIN consumer_items i ON i.slug = p.slug
     WHERE p.slug = ANY($1)`,
    [slugs],
  );
  const out = new Map<string, Map<string, number>>(slugs.map((s) => [s, new Map()]));
  for (const r of rows) if (r.usd !== null) out.get(r.slug)!.set(r.month, r.usd);
  return out;
}

/** Replace all monthly values of a computed item (so removed months disappear too). */
export async function replaceConsumerPrices(slug: string, values: { month: string; value: number }[]): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`DELETE FROM consumer_prices WHERE slug = $1`, [slug]);
    await client.query(
      `INSERT INTO consumer_prices (slug, month, value)
       SELECT $1, m, v FROM unnest($2::date[], $3::float8[]) AS t(m, v)`,
      [slug, values.map((v) => v.month), values.map((v) => v.value)],
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/** Upsert monthly values for one item. `month` is "YYYY-MM-01". */
export async function upsertConsumerPrices(slug: string, values: { month: string; value: number }[]): Promise<number> {
  if (values.length === 0) return 0;
  // unnest() turns two arrays into rows: one INSERT for all months.
  await pool.query(
    `INSERT INTO consumer_prices (slug, month, value)
     SELECT $1, m, v FROM unnest($2::date[], $3::float8[]) AS t(m, v)
     ON CONFLICT (slug, month) DO UPDATE SET value = EXCLUDED.value`,
    [slug, values.map((v) => v.month), values.map((v) => v.value)],
  );
  return values.length;
}

/**
 * Replace everything we store for a curated item: its list of price changes
 * (with sources) and its monthly values. Done in one transaction, so the
 * data file stays the single source of truth (removed entries disappear).
 */
export async function replaceCuratedItem(
  slug: string,
  changes: PriceChange[],
  monthly: { month: string; value: number }[],
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(`DELETE FROM curated_prices WHERE slug = $1`, [slug]);
    await client.query(`DELETE FROM consumer_prices WHERE slug = $1`, [slug]);
    for (const c of changes) {
      await client.query(
        `INSERT INTO curated_prices (slug, effective_date, price_usd, source_name, source_url, note)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [slug, c.effective, c.usd, c.sourceName, c.sourceUrl, c.note ?? null],
      );
    }
    await client.query(
      `INSERT INTO consumer_prices (slug, month, value)
       SELECT $1, m, v FROM unnest($2::date[], $3::float8[]) AS t(m, v)`,
      [slug, monthly.map((v) => v.month), monthly.map((v) => v.value)],
    );
    await client.query(`UPDATE consumer_items SET last_synced_at = now() WHERE slug = $1`, [slug]);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/** The OLDEST last_synced_at among `slugs` (null if any was never synced). */
export async function getLastSynced(slugs: string[]): Promise<Date | null> {
  const { rows } = await pool.query<{ last: Date | null; never: boolean }>(
    `SELECT min(last_synced_at) AS last, bool_or(last_synced_at IS NULL) AS never
     FROM consumer_items WHERE slug = ANY($1)`,
    [slugs],
  );
  return rows[0].never ? null : rows[0].last;
}

export async function markSynced(slugs: string[]): Promise<void> {
  await pool.query(`UPDATE consumer_items SET last_synced_at = now() WHERE slug = ANY($1)`, [slugs]);
}

export async function getWorkerState(key: string): Promise<string | null> {
  const { rows } = await pool.query<{ value: string }>(`SELECT value FROM worker_state WHERE key = $1`, [key]);
  return rows[0]?.value ?? null;
}

export async function setWorkerState(key: string, value: string): Promise<void> {
  await pool.query(
    `INSERT INTO worker_state (key, value, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [key, value],
  );
}

/** Drop 1-minute chunks older than `days` (TimescaleDB drops whole 7-day chunks). */
export async function dropOldMinuteBars(days: number): Promise<number> {
  const { rows } = await pool.query(`SELECT drop_chunks('bars_1m', older_than => now() - make_interval(days => $1))`, [days]);
  return rows.length;
}

// ---- Yearly BLS income data (see db/migrations/archive/003_income.sql and src/income.ts) ----

/** Upsert yearly values; returns the number of rows written. */
export async function upsertBlsAnnual(rows: { seriesId: string; year: number; value: number }[]): Promise<number> {
  if (rows.length === 0) return 0;
  await pool.query(
    `INSERT INTO bls_annual (series_id, year, value, fetched_at)
     SELECT s, y, v, now() FROM unnest($1::text[], $2::int[], $3::float8[]) AS t(s, y, v)
     ON CONFLICT (series_id, year) DO UPDATE SET value = EXCLUDED.value, fetched_at = now()`,
    [rows.map((r) => r.seriesId), rows.map((r) => r.year), rows.map((r) => r.value)],
  );
  return rows.length;
}

/** How many yearly values we hold (0 = never filled). */
export async function countBlsAnnual(): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM bls_annual`);
  return rows[0].n;
}
