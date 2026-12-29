/**
 * Worker entry point (what `docker compose` runs):
 *   1. On startup, run a default backfill (BTC bars, everyday prices, income
 *      data). It's resumable, so after the first run this only fetches
 *      whatever is missing (fast).
 *   2. Then loop forever, every REFRESH_INTERVAL_SEC seconds:
 *        - BTC: newest 1-minute and daily bars (Coinbase)
 *        - once a day: drop 1-minute bars older than MINUTE_RETENTION_DAYS
 *   3. Once an hour (inside the same loop), check whether the everyday prices
 *      need a refresh. They're monthly data, so src/goods.ts only actually
 *      calls the BLS/USDA APIs about once a day. Same check for the yearly
 *      BLS income data (calculator presets): src/income.ts calls the API at
 *      most once every 30 days.
 *
 * The worker only ever reads public price data; nothing about visitors.
 * A plain loop with `await sleep()` (instead of setInterval or cron) means a
 * slow refresh can never overlap with the next one.
 */
import { backfill } from "./backfill";
import { config } from "./config";
import { dropOldMinuteBars, pool } from "./db";
import { syncGoods } from "./goods";
import { syncIncome } from "./income";
import { syncTicker } from "./sync";
import type { Timeframe } from "./types";
import { DAY, sleep } from "./util";

let stopping = false;
const GOODS_CHECK_EVERY_MS = 60 * 60 * 1000; // 1 hour
let nextGoodsCheck = Date.now() + GOODS_CHECK_EVERY_MS; // the startup backfill just did one
let nextPrune = 0;

/** Run one step of the refresh; log and carry on if it fails. */
async function step(name: string, fn: () => Promise<unknown>): Promise<void> {
  if (stopping) return;
  try {
    await fn();
  } catch (err) {
    console.error(`refresh ${name} failed: ${(err as Error).message}`);
  }
}

async function refreshOnce(): Promise<void> {
  // Safety net: never reach back more than this in a refresh (the backfill is the tool for big ranges).
  const lookback: Record<Timeframe, number> = { "1m": 2 * DAY, "1d": 10 * DAY };
  for (const timeframe of ["1m", "1d"] as const) {
    await step(`BTC ${timeframe}`, () =>
      syncTicker("BTC", timeframe, new Date(Date.now() - lookback[timeframe]), { forwardOnly: true }),
    );
  }
  await step("minute retention", async () => {
    if (Date.now() < nextPrune) return;
    nextPrune = Date.now() + DAY;
    const n = await dropOldMinuteBars(config.minuteRetentionDays);
    if (n) console.log(`  dropped ${n} 1-minute chunks older than ${config.minuteRetentionDays} days`);
  });

  if (Date.now() >= nextGoodsCheck) {
    nextGoodsCheck = Date.now() + GOODS_CHECK_EVERY_MS;
    await step("goods", syncGoods);
    await step("income", syncIncome);
  }
}

async function main(): Promise<void> {
  console.log("Sat Market worker starting (BTC, everyday prices, income data).");
  await backfill({ what: "all" });
  console.log(`Initial backfill done. Refreshing every ${config.refreshIntervalSec}s.`);

  while (!stopping) {
    const started = Date.now();
    await refreshOnce();
    console.log(`refresh done in ${((Date.now() - started) / 1000).toFixed(1)}s`);
    await sleep(config.refreshIntervalSec * 1000);
  }
}

// Shut down cleanly when Docker stops the container.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    console.log(`${signal} received, shutting down.`);
    stopping = true;
    await pool.end().catch(() => {});
    process.exit(0);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
