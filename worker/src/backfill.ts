/**
 * One-off backfill from the command line. Safe to run again and again: it
 * skips what's already stored and upserts the rest.
 *
 * Usage (from /worker, or `docker compose exec worker npm run backfill -- ...`):
 *
 *   npm run backfill                       # everything, default ranges
 *   npm run backfill -- btc                # only BTC
 *   npm run backfill -- btc --days 1 --timeframe 1m    # last day of 1-min BTC
 *   npm run backfill -- btc --full         # re-fetch BTC, ignoring what's stored
 *   npm run backfill -- goods              # everyday prices (BLS, FRED, USDA, Economist, World Bank, subscriptions)
 *   npm run backfill -- goods --full       # ...the full history from every API, even if fetched recently
 *   npm run backfill -- income             # yearly BLS income data for the calculator presets
 *   npm run backfill -- income --full      # ...even if fetched in the last 30 days
 *
 * Defaults: 1-min BTC bars for BACKFILL_MINUTE_DAYS (30) days; daily BTC bars
 * go back as far as Coinbase has them (July 2015, see sources/coinbase.ts) for
 * the Bitcoin Standard calculator. `--days` overrides both. Everyday prices
 * cover July 2015 until now (see src/goods.ts); an install with a shorter
 * history fetches the rest on its own the next time.
 */
import { parseArgs } from "node:util";
import { config } from "./config";
import { SUBSCRIPTIONS_VERSION } from "./data/subscriptions";
import { ensureGoodsSchema, pool } from "./db";
import { syncGoods } from "./goods";
import { syncIncome } from "./income";
import { COINBASE_BTC_DAILY_START } from "./sources/coinbase";
import { syncTicker } from "./sync";
import type { Timeframe } from "./types";
import { DAY, isoDate } from "./util";

export const TARGETS = ["all", "btc", "goods", "income"] as const;

export interface BackfillOptions {
  what: (typeof TARGETS)[number];
  timeframes?: Timeframe[];
  days?: number; // overrides the per-timeframe default
  full?: boolean;
}

export async function backfill(opts: BackfillOptions): Promise<void> {
  // Migration 007 (goods history, daily_no_data), idempotent: existing installs need no manual step.
  await ensureGoodsSchema().catch((err) =>
    console.warn(`Could not apply the 007 schema changes (${(err as Error).message}); apply db/init.sql by hand.`),
  );
  if (opts.what === "goods") return backfillGoods(opts.full);
  if (opts.what === "income") return backfillIncome(opts.full);

  for (const timeframe of opts.timeframes ?? (["1d", "1m"] as const)) {
    const from = backfillStart(timeframe, opts.days);
    console.log(`Backfilling BTC ${timeframe} bars since ${isoDate(from)}...`);
    try {
      const n = await syncTicker("BTC", timeframe, from, { full: opts.full });
      console.log(`  BTC ${timeframe}: done (${n} bars fetched)`);
    } catch (err) {
      console.error(`  BTC ${timeframe}: FAILED - ${(err as Error).message}`);
    }
  }

  // Everyday prices last: they need BTC's daily bars to convert to sats.
  if (opts.what === "all") {
    await backfillGoods(opts.full);
    await backfillIncome(opts.full);
  }
}

/** Where a backfill starts. `--days` wins; otherwise daily bars start at Coinbase's very first candle. */
function backfillStart(timeframe: Timeframe, days?: number): Date {
  if (days === undefined && timeframe === "1d") return COINBASE_BTC_DAILY_START;
  return new Date(Date.now() - (days ?? config.backfillMinuteDays) * DAY);
}

/** Everyday consumer prices. Skips API calls made recently unless `force` (or the stored history is incomplete). */
async function backfillGoods(force = false): Promise<void> {
  console.log(`Syncing everyday prices (BLS, FRED, USDA, Economist, World Bank; subscriptions data ${SUBSCRIPTIONS_VERSION})...`);
  try {
    await syncGoods({ force });
    console.log("  goods: done");
  } catch (err) {
    console.error(`  goods: FAILED - ${(err as Error).message}`);
  }
}

/** Yearly BLS income data (calculator presets). Skips the API if fetched in the last 30 days unless `force`. */
async function backfillIncome(force = false): Promise<void> {
  console.log("Syncing yearly BLS income data (calculator presets)...");
  try {
    await syncIncome({ force });
    console.log("  income: done");
  } catch (err) {
    console.error(`  income: FAILED - ${(err as Error).message}`);
  }
}

// ---- Command-line entry point (only runs when this file is executed directly) ----
if (import.meta.filename === process.argv[1]) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      timeframe: { type: "string" }, // "1m" | "1d"
      days: { type: "string" },
      full: { type: "boolean", default: false },
    },
  });
  const what = (positionals[0] ?? "all") as BackfillOptions["what"];
  if (!TARGETS.includes(what)) {
    console.error(`Unknown target "${what}". Use: ${TARGETS.join(" | ")}`);
    process.exit(1);
  }
  const timeframe = values.timeframe as Timeframe | undefined;
  if (timeframe && timeframe !== "1m" && timeframe !== "1d") {
    console.error(`--timeframe must be 1m or 1d`);
    process.exit(1);
  }

  await backfill({
    what,
    timeframes: timeframe ? [timeframe] : undefined,
    days: values.days ? Number(values.days) : undefined,
    full: values.full,
  });
  await pool.end();
}
