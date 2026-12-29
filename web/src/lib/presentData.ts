/**
 * Database reads for /present (lecture mode). Every section loads on its own
 * and degrades to `null` (the slide then shows a placeholder) so one missing
 * table or stale feed never breaks the whole deck. Nothing here invents data.
 */
import "server-only";
import { getBtcDailyCloses, getGoodsLatest, getSp500Monthly } from "./queries";
import { createPriceLookup } from "./standard/prices";
import { type BenchmarkComparison, compareBenchmarks, createStockLookup, monthlyAmount, type StockPoint } from "./standard/benchmark";
import { type Day, dayFromYmd, isoFromDay, ymd } from "./standard/days";
import { DEFAULT_TAX_SETTINGS } from "./standard/tax";
import { btcAnomaly, closeJumps, type Drawdown, drawdowns, PRESENT_ITEMS, satsPerDollar, usdPerSat } from "./present";
import { changeFrom, DEFAULT_FROM, fromDate } from "./startDate";

export interface PresentBtc {
  usd: number;
  satsPerUsd: number;
  usdPerSat: number;
  /** ISO date of the newest close. */
  asOf: string;
}

export interface PresentGood {
  slug: string;
  label: string;
  firstMonth: string;
  month: string;
  firstUsd: number;
  usd: number;
  firstSats: number;
  sats: number;
  changeUsd: number;
  changeSats: number;
  /** Items whose data starts after the chosen month (shown with a "starts ..." note; they use their own first month). */
  late: boolean;
}

export interface PresentDca {
  startIso: string;
  /** Bitcoin's close on the first purchase day (hindsight: a different start looks very different). */
  startBtcUsd: number;
  endIso: string;
  monthlyUsd: number;
  months: number;
  comparison: BenchmarkComparison;
  /** Same monthly amounts as cash under the mattress: just what was put in. */
  contributedUsd: number;
  stockAsOf: string;
  dividendYield: number;
  chart: { day: number; contributed: number; stocks: number; bitcoin: number }[];
}

export interface PresentRisk {
  episodes: Drawdown[];
  lastYear: number | null;
  /** The newest daily close's day, and BTC's all-time-high close in the data. */
  athUsd: number;
  fromAthNow: number;
  firstIso: string;
  /** Annualized volatility of bitcoin's daily closes over the last 365 days (fraction), or null. */
  btcVol: number | null;
}

export interface PresentData {
  /** The chosen "measure from" month, "YYYY-MM" (default July 2015): every then-vs-now on the slides starts here. */
  from: string;
  btc: PresentBtc | null;
  /** Why the bitcoin numbers were withheld (an anomaly in the data), if they were. */
  anomaly: string | null;
  goods: PresentGood[] | null;
  dca: PresentDca | null;
  risk: PresentRisk | null;
}

const safe = async <T,>(label: string, f: () => Promise<T>): Promise<T | null> => {
  try {
    return await f();
  } catch (e) {
    console.error(`[present] ${label} failed:`, e instanceof Error ? e.message : e);
    return null;
  }
};

export const DCA_MONTHLY_USD = 1000;
export const DCA_DIVIDEND_YIELD = 0.015;

export async function loadPresentData(from: string = DEFAULT_FROM): Promise<PresentData> {
  const [closes, goodsAll, stockMonthly] = await Promise.all([
    safe("btc closes", getBtcDailyCloses),
    safe("goods", () => getGoodsLatest(undefined, fromDate(from))),
    safe("sp500 monthly", getSp500Monthly),
  ]);

  const anomaly = closes ? btcAnomaly(closes) : "no bitcoin prices";
  const jumps = closes ? closeJumps(closes) : [];
  const okCloses = closes && closes.length > 30 && !anomaly && jumps.length === 0 ? closes : null;
  // A bitcoin price jump between consecutive days that no real market produced is a data bug (the Grayscale "BTC" ETF
  // once overwrote the bars): withhold every bitcoin number rather than show it.
  const anomalyText = anomaly ?? (jumps.length > 0 ? `${jumps.length} implausible daily jump(s) in the bitcoin prices` : null);

  const btc: PresentBtc | null = okCloses
    ? (() => {
        const [day, usd] = okCloses[okCloses.length - 1];
        return { usd, satsPerUsd: satsPerDollar(usd)!, usdPerSat: usdPerSat(usd)!, asOf: isoFromDay(day) };
      })()
    : null;

  // 2. everyday items
  const goods: PresentGood[] | null = goodsAll
    ? PRESENT_ITEMS.flatMap(({ slug, label }) => {
        const i = goodsAll.find((g) => g.slug === slug);
        if (!i || i.firstUsd == null || i.usd == null || i.firstSats == null || i.sats == null || !i.firstMonth || !i.month) return [];
        if (!(i.firstUsd > 0) || !(i.firstSats > 0) || i.firstMonth >= i.month) return [];
        return [
          {
            slug,
            label,
            firstMonth: i.firstMonth,
            month: i.month,
            firstUsd: i.firstUsd,
            usd: i.usd,
            firstSats: i.firstSats,
            sats: i.sats,
            changeUsd: changeFrom(i.firstUsd, i.usd)!,
            changeSats: changeFrom(i.firstSats, i.sats)!,
            late: i.firstMonth > fromDate(from),
          },
        ];
      })
    : null;

  // 3. the canned calculator example + Ramsey-style comparison
  const dca = okCloses ? buildDca(okCloses, stockMonthly, from) : null;

  // 5. risks, from the daily closes
  const risk: PresentRisk | null = okCloses
    ? (() => {
        const last = okCloses[okCloses.length - 1];
        const ath = okCloses.reduce((m, c) => Math.max(m, c[1]), 0);
        const yearAgo = okCloses.find((c) => c[0] >= last[0] - 365);
        return {
          episodes: drawdowns(okCloses, 0.3),
          lastYear: yearAgo ? last[1] / yearAgo[1] - 1 : null,
          athUsd: ath,
          fromAthNow: last[1] / ath - 1,
          firstIso: isoFromDay(okCloses[0][0]),
          btcVol: annualVol(okCloses.filter((c) => c[0] >= last[0] - 365).map((c) => c[1])),
        };
      })()
    : null;

  return { from, btc, anomaly: anomalyText, goods, dca, risk };
}

/** Annualized volatility (365 days) of a run of daily prices, from the standard deviation of daily log returns. */
export function annualVol(prices: readonly number[]): number | null {
  const r: number[] = [];
  for (let i = 1; i < prices.length; i++) if (prices[i - 1] > 0 && prices[i] > 0) r.push(Math.log(prices[i] / prices[i - 1]));
  if (r.length < 30) return null;
  const mean = r.reduce((a, b) => a + b, 0) / r.length;
  const variance = r.reduce((a, b) => a + (b - mean) ** 2, 0) / (r.length - 1);
  return Math.sqrt(variance * 365);
}

/**
 * $1,000 a month from the chosen month (by default August 2015, the first full month after bitcoin's first close):
 * cash, an S&P 500 index fund, bitcoin (the Ramsey-style comparison).
 */
export function buildDca(closes: [number, number][], stockMonthly: [number, number][] | null, from: string = DEFAULT_FROM): PresentDca | null {
  if (!stockMonthly || stockMonthly.length < 13) return null;
  const btc = createPriceLookup(closes);
  const first = ymd(btc.firstDay);
  // the first full month after bitcoin's first close, on the 1st
  const firstFull: Day = dayFromYmd(first.year, first.month + 1, 1);
  const chosen: Day = dayFromYmd(Number(from.slice(0, 4)), Number(from.slice(5, 7)) - 1, 1); // dayFromYmd's month is 0-based
  const startDay: Day = Math.max(firstFull, chosen);
  const today = btc.lastDay;
  const stock = createStockLookup(stockMonthly as StockPoint[], { dividendYield: DCA_DIVIDEND_YIELD, realUntil: today });
  if (!stock || startDay < stock.firstDay) return null;
  const comparison = compareBenchmarks({
    startDay,
    today,
    endDay: today,
    monthlyUsd: monthlyAmount({ kind: "fixed", usd: DCA_MONTHLY_USD }),
    btc,
    stock,
    tax: { ...DEFAULT_TAX_SETTINGS, baseYear: ymd(today).year },
  });
  if (!comparison.stocks || !comparison.bitcoin) return null;
  const sPts = comparison.stocks.points;
  const bPts = comparison.bitcoin.points;
  const n = Math.min(sPts.length, bPts.length);
  const chart = Array.from({ length: n }, (_, i) => ({
    day: sPts[i].day,
    contributed: sPts[i].contributedUsd,
    stocks: sPts[i].valueUsd,
    bitcoin: bPts[i].valueUsd,
  }));
  const lastStock = stockMonthly[stockMonthly.length - 1][0];
  return {
    startIso: isoFromDay(startDay),
    startBtcUsd: btc.closeOn(startDay),
    endIso: isoFromDay(today),
    monthlyUsd: DCA_MONTHLY_USD,
    months: comparison.bitcoin.contributions,
    comparison,
    contributedUsd: comparison.bitcoin.contributedUsd,
    stockAsOf: isoFromDay(lastStock),
    dividendYield: DCA_DIVIDEND_YIELD,
    chart,
  };
}
