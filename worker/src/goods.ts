/**
 * Everyday consumer prices: "make sure the DB has monthly prices for every
 * item in src/data/items.ts, from July 2015 on". Used by the backfill
 * (`npm run backfill -- goods`) and by the refresh loop in index.ts.
 *
 * One fetcher per provider (items.ts `provider`):
 *   - BLS (eggs, gasoline, CPI...): every series in as few requests as the
 *     API allows (bls.ts): the full history is 1 request with BLS_API_KEY,
 *     2 without; the daily refresh asks for this year and last (1 request).
 *     The regional / metro prices (location setting) are a second set:
 *     78 series: full history 2 requests with a key, 8 without; the daily
 *     refresh 2 with a key, 4 without.
 *   - FRED (median home, mortgage rate, income, minimum wage, S&P 500): one
 *     CSV per series, no key, once a day.
 *   - USDA (live cattle): one request a day.
 *   - The Economist (Big Mac) and the World Bank (gold): a file each, at most
 *     once a week (they publish twice a year / monthly).
 *   - Curated (subscriptions): no network, src/data/subscriptions.ts,
 *     re-applied on every sync.
 *   - Derived (grocery bag, a month of living): sums of the items above,
 *     recomputed from the database on every sync.
 *
 * Self-healing: for every provider, worker_state remembers which history was
 * fetched completely ("goods_coverage:<provider>" = FIRST_MONTH + the series
 * list). When that doesn't match (a fresh database, an install that only had
 * data since 2020, or a new series in the catalog), the next sync fetches the
 * full history once, whatever last_synced_at says. After a failure it waits
 * RETRY_HOURS before trying again, so a used-up BLS quota isn't hammered.
 *
 * The sats values themselves are not stored: the consumer_prices_sats view
 * computes them from BTC's monthly average close (see migration 001).
 */
import {
  ensureGoodsSchema,
  getConsumerUsd,
  getLastSynced,
  getStoredRange,
  getWorkerState,
  markSynced,
  replaceConsumerPrices,
  replaceCuratedItem,
  setWorkerState,
  syncConsumerItems,
  upsertAreaPrices,
  upsertConsumerPrices,
} from "./db";
import {
  AREA_ITEMS,
  areaSeries,
  GROCERY_BAG,
  HOUSEHOLD_BASKET,
  INDEX_BASE_MONTH,
  ITEMS,
  type ItemDef,
  MORTGAGE,
  type Provider,
} from "./data/items";
import { SP500_SHILLER } from "./data/sp500Shiller";
import { SUBSCRIPTION_PRICES } from "./data/subscriptions";
import { type FetchPlan, holdSteps, loanPayment, monthOf, planFetch, round, splice, weightedSum } from "./goodsMath";
import { blsMonthlySeries, type MonthlyValue } from "./sources/bls";
import { bigMacUsPrices } from "./sources/economist";
import { fredSeries } from "./sources/fred";
import { usdaLiveCattleMonthly } from "./sources/usda";
import { worldBankGoldMonthly } from "./sources/worldbank";
import { syncTicker } from "./sync";
import { isoDate } from "./util";

/**
 * Our data window starts here: July 2015, the month of the first BTC daily
 * candle (2015-07-20, the start of the Bitcoin Standard calculator's data).
 */
export const FIRST_MONTH = "2015-07-01";

/** Don't call the same provider again if its last success is younger than this. */
const MIN_HOURS: Record<Exclude<Provider, "curated" | "derived"> | "bls-area", number> = {
  bls: 23,
  "bls-area": 23,
  usda: 23,
  fred: 23,
  economist: 24 * 7,
  worldbank: 24 * 7,
};
/** After a failed attempt, wait this long before the next one. */
const RETRY_HOURS = 3;

export interface GoodsOptions {
  /** Fetch the full history from every API, even if we did so recently. */
  force?: boolean;
}

export async function syncGoods(opts: GoodsOptions = {}): Promise<void> {
  await ensureGoodsSchema();
  await syncConsumerItems(ITEMS, INDEX_BASE_MONTH);

  // Sats need a BTC price for every month, so make sure daily BTC bars go back
  // to FIRST_MONTH (the default BTC backfill already starts on 2015-07-20).
  const first = new Date(`${FIRST_MONTH}T00:00:00Z`);
  const btc = await getStoredRange("1d", "BTC");
  if (!btc || btc.first > new Date(Date.UTC(2015, 6, 20))) await syncTicker("BTC", "1d", first);

  await syncCurated();
  await runProvider("bls", opts, syncBls);
  await syncAreaPrices(opts);
  await runProvider("fred", opts, syncFred);
  await runProvider("usda", opts, syncUsda);
  await runProvider("economist", opts, syncBigMac);
  await runProvider("worldbank", opts, syncGold);
  await syncDerived();
}

const byProvider = (p: Provider) => ITEMS.filter((it) => it.provider === p);

/**
 * Run one provider's fetcher if planFetch says so. Errors are logged, not thrown.
 * `custom` (the regional prices): other items/series than the provider's own,
 * and the last success kept in worker_state instead of consumer_items.
 */
async function runProvider(
  provider: keyof typeof MIN_HOURS,
  opts: GoodsOptions,
  fetcher: (items: ItemDef[], plan: Exclude<FetchPlan, null>) => Promise<void>,
  custom?: { items: ItemDef[]; series: string[] },
): Promise<void> {
  const items = custom?.items ?? byProvider(provider as Provider);
  if (items.length === 0) return;
  const slugs = items.map((it) => it.slug);
  const series = custom?.series ?? items.map((it) => [it.seriesId, it.spliceSeriesId].filter(Boolean).join("+"));
  const wanted = `${FIRST_MONTH}|${series.join(",")}`;
  const successKey = `goods_success:${provider}`;
  const [coverage, attempt, lastSuccess] = await Promise.all([
    getWorkerState(`goods_coverage:${provider}`),
    getWorkerState(`goods_attempt:${provider}`),
    custom ? getWorkerState(successKey).then((v) => (v ? new Date(v) : null)) : getLastSynced(slugs),
  ]);
  const plan = planFetch({
    force: !!opts.force,
    coverage,
    wanted,
    lastSuccess,
    lastAttempt: attempt ? new Date(attempt) : null,
    now: new Date(),
    minHours: MIN_HOURS[provider],
    retryHours: RETRY_HOURS,
  });
  if (!plan) return;
  await setWorkerState(`goods_attempt:${provider}`, new Date().toISOString());
  try {
    if (plan === "full" && coverage !== wanted) console.log(`  goods ${provider}: fetching the full history since ${FIRST_MONTH}...`);
    await fetcher(items, plan);
    if (custom) await setWorkerState(successKey, new Date().toISOString());
    else await markSynced(slugs);
    if (plan === "full") await setWorkerState(`goods_coverage:${provider}`, wanted);
  } catch (err) {
    // A failing source shouldn't stop the others (or the BTC refresh loop).
    console.error(`  goods ${provider}: FAILED - ${(err as Error).message} (next try in ${RETRY_HOURS}h or later)`);
  }
}

/** Every month since FIRST_MONTH up to the current one. */
const currentMonth = () => monthOf(isoDate(new Date()));
const since = (values: MonthlyValue[], from: string) => values.filter((v) => v.month >= from);

async function syncBls(items: ItemDef[], plan: Exclude<FetchPlan, null>): Promise<void> {
  const thisYear = new Date().getUTCFullYear();
  const startYear = plan === "full" ? Number(FIRST_MONTH.slice(0, 4)) : thisYear - 1;
  const ids = [...new Set(items.flatMap((it) => [it.seriesId!, ...(it.spliceSeriesId ? [it.spliceSeriesId] : [])]))];
  const series = await blsMonthlySeries(ids, startYear, thisYear);
  for (const it of items) {
    let values = since(series.get(it.seriesId!) ?? [], FIRST_MONTH);
    // A splice only matters while the main series starts after FIRST_MONTH,
    // and needs the main series' first month: only on a full fetch.
    if (it.spliceSeriesId && plan === "full") values = splice(values, since(series.get(it.spliceSeriesId) ?? [], FIRST_MONTH));
    await upsertConsumerPrices(it.slug, values);
    console.log(`  goods ${it.slug} (BLS ${it.seriesId}${it.spliceSeriesId && plan === "full" ? ` + ${it.spliceSeriesId}` : ""}): ${describe(values)}`);
  }
}

/**
 * Regional / metro average prices (consumer_prices_area) for the location
 * setting. Same plan as the national BLS items (full history once, then this
 * year and last). 78 series: the full history is 2 requests with a key
 * (50 series x 20 years), 8 without (25 series x 10 years).
 */
async function syncAreaPrices(opts: GoodsOptions): Promise<void> {
  const wanted = areaSeries();
  const items = ITEMS.filter((it) => AREA_ITEMS[it.slug]);
  await runProvider(
    "bls-area",
    opts,
    async (_items, plan) => {
      const thisYear = new Date().getUTCFullYear();
      const startYear = plan === "full" ? Number(FIRST_MONTH.slice(0, 4)) : thisYear - 1;
      const series = await blsMonthlySeries(wanted.map(([, , id]) => id), startYear, thisYear, { quiet: true });
      let withData = 0;
      for (const [slug, area, id] of wanted) {
        const values = since(series.get(id) ?? [], FIRST_MONTH);
        if (values.length) withData++;
        await upsertAreaPrices(slug, area, values);
      }
      console.log(`  goods regional prices (BLS): ${withData} of ${wanted.length} regional/metro series have data`);
    },
    { items, series: wanted.map(([, , id]) => id) },
  );
}

async function syncFred(items: ItemDef[]): Promise<void> {
  const from = "2015-01-01"; // a little before FIRST_MONTH, so quarterly/annual values cover it
  const until = currentMonth();
  for (const it of items) {
    let values: MonthlyValue[];
    switch (it.slug) {
      case "median-home": {
        values = holdSteps(await fredSeries("MSPUS", from), 3, { from: FIRST_MONTH, until });
        break;
      }
      case "mortgage-payment": {
        // Payment on the median home (held per quarter) at the month's average 30-year rate.
        const home = new Map(holdSteps(await fredSeries("MSPUS", from), 3, { from: FIRST_MONTH, until }).map((v) => [v.month, v.value]));
        const rates = await fredSeries("MORTGAGE30US", from, { monthlyAverage: true });
        values = rates
          .map((r) => ({ month: monthOf(r.date), rate: r.value, price: home.get(monthOf(r.date)) }))
          .filter((r) => r.month >= FIRST_MONTH && r.price !== undefined)
          .map((r) => ({ month: r.month, value: round(loanPayment(r.price! * (1 - MORTGAGE.downPayment), r.rate, MORTGAGE.years), 2) }));
        break;
      }
      case "median-income": {
        values = holdSteps(await fredSeries("MEHOINUSA646N", from), 12, { from: FIRST_MONTH, until });
        break;
      }
      case "sp500": {
        const fredMonths = (await fredSeries("SP500", from, { monthlyAverage: true })).map((v) => ({ month: monthOf(v.date), value: v.value }));
        const have = new Set(fredMonths.map((v) => v.month));
        const shiller = SP500_SHILLER.map(([m, value]) => ({ month: `${m}-01`, value })).filter((v) => !have.has(v.month));
        // FRED's newest month is the average so far; that's what BTC's current month is too.
        values = since([...shiller, ...fredMonths].sort((a, b) => a.month.localeCompare(b.month)), FIRST_MONTH);
        break;
      }
      default: {
        values = since((await fredSeries(it.seriesId!, from)).map((v) => ({ month: monthOf(v.date), value: v.value })), FIRST_MONTH);
      }
    }
    await replaceConsumerPrices(it.slug, values);
    console.log(`  goods ${it.slug} (FRED ${it.seriesId}): ${describe(values)}`);
  }
}

async function syncUsda(items: ItemDef[], plan: Exclude<FetchPlan, null>): Promise<void> {
  const from = plan === "full" ? FIRST_MONTH : `${new Date().getUTCFullYear() - 1}-01-01`;
  const values = await usdaLiveCattleMonthly(new Date(`${from}T00:00:00Z`));
  for (const it of items) {
    await upsertConsumerPrices(it.slug, values);
    console.log(`  goods ${it.slug} (USDA ${it.seriesId}): ${describe(values)}`);
  }
}

async function syncBigMac(items: ItemDef[]): Promise<void> {
  const prices = await bigMacUsPrices();
  const values = holdSteps(prices, 6, { from: FIRST_MONTH, until: currentMonth(), holdLatest: true });
  for (const it of items) {
    await replaceConsumerPrices(it.slug, values);
    console.log(`  goods ${it.slug} (Economist Big Mac index, ${prices.length} U.S. surveys): ${describe(values)}`);
  }
}

async function syncGold(items: ItemDef[]): Promise<void> {
  const values = await worldBankGoldMonthly(FIRST_MONTH);
  for (const it of items) {
    await upsertConsumerPrices(it.slug, values);
    console.log(`  goods ${it.slug} (World Bank Pink Sheet): ${describe(values)}`);
  }
}

/** Sums of other items (no network): the grocery bag first, then the household month that uses it. */
async function syncDerived(): Promise<void> {
  for (const [slug, weights] of [
    ["grocery-bag", GROCERY_BAG],
    ["household-basket", HOUSEHOLD_BASKET],
  ] as const) {
    const values = since(weightedSum(await getConsumerUsd(Object.keys(weights)), weights), FIRST_MONTH);
    await replaceConsumerPrices(slug, values);
    await markSynced([slug]);
  }
}

/** Expand the curated price changes into one value per month and store both. */
async function syncCurated(): Promise<void> {
  const today = isoDate(new Date());
  for (const it of byProvider("curated")) {
    const changes = SUBSCRIPTION_PRICES[it.slug];
    if (!changes) {
      console.warn(`  goods ${it.slug}: no entry in src/data/subscriptions.ts, skipping`);
      continue;
    }
    const monthly = monthsSince(FIRST_MONTH).map((month) => {
      // The price in effect on the month's last day (or today, for the current month).
      const day = minDate(lastDayOfMonth(month), today);
      const current = changes.filter((c) => c.effective <= day).at(-1);
      return current ? { month, value: current.usd } : null;
    });
    await replaceCuratedItem(it.slug, changes, monthly.filter((m) => m !== null));
  }
}

/** "135 months, 2015-07 .. 2026-08 = 2.272" (for the logs). */
function describe(values: { month: string; value: number }[]): string {
  const last = values.at(-1);
  if (!last) return "no data";
  return `${values.length} months, ${values[0].month.slice(0, 7)} .. ${last.month.slice(0, 7)} = ${last.value}`;
}

// ---- Small date helpers. Dates are "YYYY-MM-DD" strings, which compare correctly as text. ----

/** ["2015-07-01", "2015-08-01", ..., first day of the current month] */
function monthsSince(first: string): string[] {
  const months: string[] = [];
  const now = new Date();
  for (let d = new Date(`${first}T00:00:00Z`); d <= now; d.setUTCMonth(d.getUTCMonth() + 1)) {
    months.push(isoDate(d));
  }
  return months;
}

/** "2024-02-01" -> "2024-02-29" */
function lastDayOfMonth(month: string): string {
  const d = new Date(`${month}T00:00:00Z`);
  return isoDate(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)));
}

const minDate = (a: string, b: string) => (a < b ? a : b);
