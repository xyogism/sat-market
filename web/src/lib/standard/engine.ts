/**
 * The Bitcoin Standard engine: replays dated cash flows against BTC's daily
 * closes, side by side for two scenarios.
 *
 *   Bitcoin Standard: all your money is in BTC. On the switch date, the
 *   starting cash above an optional cash buffer is converted to BTC at that
 *   day's close (one FIFO lot), and every dollar of income is converted to
 *   BTC on the day it arrives. Expenses are paid from the buffer first; once
 *   it's gone (or if there is none), BTC is sold to pay them, oldest lots
 *   first (FIFO), and each sale's gain or loss is recorded as short or long
 *   term.
 *
 *   Dollars (the baseline): the same starting cash, income and expenses, all
 *   kept in dollars. Any BTC held at the switch is still held, so the
 *   comparison isolates one decision: moving your money into BTC or not.
 *
 * It is a pure function: same inputs -> same outputs, no network, no clock,
 * no randomness. That makes it easy to unit test (engine.test.ts) and cheap
 * to re-run in the browser on every input change.
 *
 * Generic on purpose:
 *   - It takes a list of CashFlowEvents, not "salary + frequency". The
 *     synthetic schedule (schedule.ts) is one source of events; real bank
 *     transactions would be another.
 *   - The order in which lots are sold comes from a LotSelector (lots.ts):
 *     FIFO, HIFO or LIFO.
 *
 * Choices worth knowing:
 *   - The switch-date conversion happens before that day's events.
 *   - The buffer is one-time: paychecks repay debt, then go 100% into BTC;
 *     they never refill the buffer.
 *   - On a day with both a paycheck and a bill, the paycheck lands first.
 *   - If BTC runs out too, the unpaid part of a bill becomes debt (negative
 *     cash). The next paycheck repays that debt before buying BTC.
 *   - Starting BTC counts as one lot acquired on the switch date (its real
 *     purchase date is future work), so its holding period starts there.
 *   - Taxes (optional, tax.ts): each tax year's capital gains tax is paid on
 *     April 15 of the next year (every day has a price: missing closes are
 *     forward-filled), from buffer cash first, then by selling BTC with the
 *     same lot method. Those sales are gains of the year they happen in.
 *     A negative bill (a loss offsetting other income) is received that day
 *     and treated like income. Unpaid tax (last year's before April 15, plus
 *     this year's so far) is subtracted in the after-tax net worth.
 *     The dollars baseline never sells BTC, so it pays no capital gains tax.
 *   - Projection: days after `historicalEndDay` run exactly the same way on
 *     made-up prices; they're marked projected and summarised separately.
 *   - Planner (optional): a hook called at the start of every day
 *     with the holdings so far. It can add that day's cash flows (loan
 *     payments that stop once a loan is repaid, a payoff when BTC is up X%)
 *     and take assets without a sale (a bankruptcy trustee). Its flows are
 *     handled exactly like the others, in both scenarios.
 *   - Log (optional, `keepLog`): every movement of the Bitcoin Standard
 *     wallet, for the double-entry ledger (lib/ledger/).
 *   - Fees and slippage are ignored.
 */
import { type Day, dayFromYmd, ymd } from "./days";
import { FIFO, type LotSelector } from "./lots";
import type { PriceLookup } from "./prices";
import { computeYearTax, type GainsByTerm, type YearTax } from "./tax";
import type {
  CashFlowEvent,
  Holdings,
  LogEntry,
  Lot,
  OwedTax,
  Sale,
  SeriesPoint,
  SimulationInputs,
  SimulationResult,
  Summary,
  YearRow,
} from "./types";

/** Held for MORE than this many days = long term (U.S. rule: more than one year). */
export const LONG_TERM_AFTER_DAYS = 365;

/** The ledger accounts used when an event doesn't name one. */
export const DEFAULT_INCOME_ACCOUNT = "income:take-home";
export const DEFAULT_EXPENSE_ACCOUNT = "expense:living";

/** Smaller amounts are floating-point dust and count as zero (1e-10 BTC = 1/100 of a sat). */
const DUST_BTC = 1e-10;
const DUST_USD = 1e-6;

/** April 15 of `year`: when the previous year's tax is due. */
export const taxDueDay = (year: number): Day => dayFromYmd(year, 3, 15);

/** The Bitcoin Standard side while the simulation runs. */
interface Wallet {
  /** Buffer cash that hasn't been spent yet; negative = debt. */
  cashUsd: number;
  /** Open lots, oldest first. */
  lots: Lot[];
  /** Running total of BTC in `lots` (cheaper than summing the lots every day). */
  btc: number;
}

/** Totals that start again from zero for every year row. */
type RowTotals = Pick<
  YearRow,
  | "incomeUsd"
  | "expensesUsd"
  | "btcBought"
  | "btcSold"
  | "realizedShortUsd"
  | "realizedLongUsd"
  | "paychecks"
  | "taxesPaidUsd"
  | "btcSoldForTaxes"
>;

const emptyTotals = (): RowTotals => ({
  incomeUsd: 0,
  expensesUsd: 0,
  btcBought: 0,
  btcSold: 0,
  realizedShortUsd: 0,
  realizedLongUsd: 0,
  paychecks: 0,
  taxesPaidUsd: 0,
  btcSoldForTaxes: 0,
});

const holdings = (cashUsd: number, btc: number, btcUsd: number): Holdings => ({
  cashUsd,
  btc,
  netWorthUsd: cashUsd + btc * btcUsd,
});

/** What a summary needs that isn't in the rows or the series point. */
interface Snapshot {
  costBasisUsd: number;
  owed: OwedTax[];
}

export function simulate(inputs: SimulationInputs, prices: PriceLookup, selector: LotSelector = FIFO): SimulationResult {
  const { startDay, endDay, startCashUsd, startBtc } = inputs;
  if (endDay < startDay) throw new RangeError("endDay is before startDay");
  const histEnd = Math.min(Math.max(inputs.historicalEndDay ?? endDay, startDay), endDay);
  const tax = inputs.tax ?? null;

  const eventsByDay = groupByDay(inputs.events, startDay, endDay);
  const planner = inputs.planner ?? null;
  const keepLog = inputs.keepLog ?? false;
  const log: LogEntry[] = [];

  // Switch date: keep the buffer (at most all the cash) as dollars, convert the rest.
  const startBufferUsd = Math.min(Math.max(startCashUsd, 0), Math.max(inputs.cashBufferUsd, 0));
  const wallet: Wallet = {
    cashUsd: startBufferUsd,
    lots: startBtc > 0 ? [{ acquiredDay: startDay, btc: startBtc, costUsd: startBtc * inputs.startBtcCostPerBtc }] : [],
    btc: startBtc,
  };
  const convertedAtSwitchUsd = Math.max(startCashUsd - startBufferUsd, 0);
  if (keepLog) {
    // Opening balances, as if everything were cash that then bought the starting BTC.
    const startCostUsd = startBtc > 0 ? startBtc * inputs.startBtcCostPerBtc : 0;
    if (startCashUsd + startCostUsd > 0) log.push({ day: startDay, t: "in", usd: Math.max(startCashUsd, 0) + startCostUsd, account: "equity:opening" });
    if (startBtc > 0) log.push({ day: startDay, t: "buy", usd: startCostUsd, btc: startBtc });
  }
  const convertedAtSwitchBtc = buyBtc(wallet, convertedAtSwitchUsd, startDay, prices.closeOn(startDay));
  if (keepLog && convertedAtSwitchBtc > 0) log.push({ day: startDay, t: "buy", usd: convertedAtSwitchUsd, btc: convertedAtSwitchBtc });
  let dollarsCashUsd = startCashUsd; // the baseline: BTC stays at startBtc, only cash moves

  const series: SeriesPoint[] = [];
  const keepSeries = inputs.keepSeries ?? true;
  let histPoint: SeriesPoint | null = null;
  let lastPoint: SeriesPoint | null = null;
  const years: YearRow[] = [];
  const sales: Sale[] = [];
  let row = emptyTotals();
  row.btcBought = convertedAtSwitchBtc; // the conversion counts as bought in the switch year
  let rowStart = startDay;
  let cashRanOutDay: Day | null = null;
  let btcRanOutDay: Day | null = null;
  let dollarsDebtDay: Day | null = null;

  // ---- Tax state ----
  let taxYear = ymd(startDay).year;
  let realized: GainsByTerm = { shortUsd: 0, longUsd: 0 }; // this tax year so far
  let carry: GainsByTerm = { shortUsd: 0, longUsd: 0 }; // losses carried into this tax year
  let current: YearTax | null = null; // this year's tax so far (recomputed after each sale)
  const pending: OwedTax[] = []; // finished years not paid yet
  const taxYears: YearTax[] = [];
  const currentTax = (): YearTax | null => (tax ? (current ??= computeYearTax(taxYear, realized, carry, tax)) : null);
  const owedList = (): OwedTax[] => {
    const now = currentTax();
    return now ? [...pending, { year: taxYear, usd: now.taxUsd, dueDay: taxDueDay(taxYear + 1), accrued: true }] : [];
  };

  const recordSales = (list: Sale[], forTaxes: boolean) => {
    for (const sale of list) {
      sales.push(sale);
      if (keepLog) log.push({ day: sale.day, t: "sell", btc: sale.btc, proceedsUsd: sale.proceedsUsd, costUsd: sale.costUsd });
      row.btcSold += sale.btc;
      if (forTaxes) row.btcSoldForTaxes += sale.btc;
      const gain = sale.proceedsUsd - sale.costUsd;
      if (sale.term === "short") {
        row.realizedShortUsd += gain;
        realized.shortUsd += gain;
      } else {
        row.realizedLongUsd += gain;
        realized.longUsd += gain;
      }
      current = null;
    }
  };

  /** Pay `usd` from buffer cash, then BTC, then debt (bills and taxes alike). */
  const pay = (usd: number, day: Day, btcUsd: number, forTaxes: boolean) => {
    const paid = payExpense(wallet, usd, day, btcUsd, selector);
    if (paid.soldBtc || paid.debtUsd) cashRanOutDay ??= day;
    if (paid.debtUsd) btcRanOutDay ??= day;
    recordSales(paid.sales, forTaxes);
  };

  /** Income (or a tax saving) arrives: repay unpaid bills, then buy BTC. */
  const receive = (usd: number, day: Day, btcUsd: number) => {
    const before = wallet.cashUsd;
    const btc = receiveIncome(wallet, usd, day, btcUsd);
    if (keepLog && btc > 0) log.push({ day, t: "buy", usd: usd - (wallet.cashUsd - before), btc });
    return btc;
  };

  let snapshot: Snapshot | null = null;
  let projectionSnapshot: Snapshot | null = null;

  for (let day = startDay; day <= endDay; day++) {
    const btcUsd = prices.closeOn(day);
    const { year: y } = ymd(day);

    // New calendar year: last year's tax bill is final, due next April 15.
    if (tax && y !== taxYear) {
      const done = currentTax()!;
      taxYears.push(done);
      pending.push({ year: taxYear, usd: done.taxUsd, dueDay: taxDueDay(taxYear + 1), accrued: false });
      carry = done.carryOut;
      realized = { shortUsd: 0, longUsd: 0 };
      taxYear = y;
      current = null;
    }

    let todays = eventsByDay.get(day) ?? [];
    if (planner) {
      const actions = planner.beforeDay({
        day,
        btcUsd,
        cashUsd: wallet.cashUsd,
        btc: wallet.btc,
        dollarsCashUsd,
        projected: day > histEnd,
      });
      if (actions?.surrender) {
        const { standardUsd, dollarsUsd, account } = actions.surrender;
        const taken = surrenderAssets(wallet, Math.max(standardUsd, 0), day, btcUsd, selector);
        if (keepLog && (taken.cashUsd > 0 || taken.btc > 0)) log.push({ day, t: "surrender", ...taken, marketUsd: taken.btc * btcUsd, account });
        dollarsCashUsd -= Math.min(Math.max(dollarsUsd, 0), Math.max(dollarsCashUsd, 0));
      }
      if (actions?.events?.length) todays = [...todays, ...actions.events].sort((a, b) => rank(a) - rank(b));
    }

    for (const ev of todays) {
      if (!(ev.usd > 0)) continue;
      if (ev.kind === "income") {
        row.paychecks++;
        row.incomeUsd += ev.usd;
        dollarsCashUsd += ev.usd;
        if (keepLog) log.push({ day, t: "in", usd: ev.usd, account: ev.account ?? DEFAULT_INCOME_ACCOUNT });
        row.btcBought += receive(ev.usd, day, btcUsd);
      } else {
        row.expensesUsd += ev.usd;
        dollarsCashUsd -= ev.usd;
        if (dollarsCashUsd < -DUST_USD) dollarsDebtDay ??= day;
        pay(ev.usd, day, btcUsd, false);
        if (keepLog) log.push({ day, t: "out", usd: ev.usd, account: ev.account ?? DEFAULT_EXPENSE_ACCOUNT });
      }
    }

    // Tax day (after the day's paychecks and bills).
    while (pending.length > 0 && pending[0].dueDay <= day) {
      const due = pending.shift()!;
      row.taxesPaidUsd += due.usd;
      if (due.usd > DUST_USD) {
        pay(due.usd, day, btcUsd, true);
        if (keepLog) log.push({ day, t: "tax", usd: due.usd });
      } else if (due.usd < -DUST_USD) {
        if (keepLog) log.push({ day, t: "tax", usd: due.usd });
        row.btcBought += receive(-due.usd, day, btcUsd); // a saving: like income
      }
    }

    const owed = owedList();
    const taxOwedUsd = owed.reduce((acc, o) => acc + o.usd, 0);
    const standard = holdings(wallet.cashUsd, wallet.btc, btcUsd);
    const point: SeriesPoint = {
      day,
      btcUsd,
      standard,
      dollars: holdings(dollarsCashUsd, startBtc, btcUsd),
      taxOwedUsd,
      standardAfterTaxUsd: standard.netWorthUsd - taxOwedUsd,
      projected: day > histEnd,
    };
    if (keepSeries) series.push(point);
    if (day === histEnd) histPoint = point;
    lastPoint = point;

    // Close the row at the end of a calendar year, at the last real price, and at the end.
    if (day === endDay || day === histEnd || ymd(day + 1).year !== y) {
      years.push({
        year: y,
        startDay: rowStart,
        endDay: day,
        projected: day > histEnd,
        standard: point.standard,
        dollars: point.dollars,
        taxOwedUsd: currentTax()?.taxUsd ?? 0,
        afterTaxNetWorthUsd: point.standardAfterTaxUsd,
        ...row,
      });
      row = emptyTotals();
      rowStart = day + 1;
    }
    // What the summaries need from this moment: at the last real price, and at the end of a projection.
    if (day === histEnd || day === endDay) {
      const snap = { costBasisUsd: wallet.lots.reduce((acc, lot) => acc + lot.costUsd, 0), owed };
      if (day === histEnd) snapshot = snap;
      else projectionSnapshot = snap;
    }
  }

  const flags = { cashRanOutDay, btcRanOutDay, dollarsDebtDay };
  const constants = { convertedAtSwitchUsd: convertedAtSwitchBtc > 0 ? convertedAtSwitchUsd : 0, convertedAtSwitchBtc, startBufferUsd };
  const summary = summarize(years.filter((r) => !r.projected), histPoint!, snapshot!, flags, constants);
  const projection = histEnd < endDay ? summarize(years, lastPoint!, projectionSnapshot!, flags, constants) : null;

  return {
    summary,
    projection,
    lotMethod: selector.name,
    taxYears,
    series,
    years,
    sales,
    openLots: wallet.lots.map((lot) => ({ ...lot })),
    log,
  };
}

/** Totals over `rows` + the holdings at `point`. Flags after the point's day are ignored. */
function summarize(
  rows: YearRow[],
  point: SeriesPoint,
  snap: Snapshot,
  flags: { cashRanOutDay: Day | null; btcRanOutDay: Day | null; dollarsDebtDay: Day | null },
  constants: Pick<Summary, "convertedAtSwitchUsd" | "convertedAtSwitchBtc" | "startBufferUsd">,
): Summary {
  const sum = (pick: (r: YearRow) => number) => rows.reduce((acc, r) => acc + pick(r), 0);
  const upTo = (d: Day | null) => (d !== null && d <= point.day ? d : null);
  const btcBought = sum((r) => r.btcBought);
  const btcSold = sum((r) => r.btcSold);
  const differenceUsd = point.standard.netWorthUsd - point.dollars.netWorthUsd;
  const afterTaxDifferenceUsd = point.standardAfterTaxUsd - point.dollars.netWorthUsd;
  const pct = (diff: number) => (point.dollars.netWorthUsd > 0 ? diff / point.dollars.netWorthUsd : null);

  return {
    endDay: point.day,
    btcUsd: point.btcUsd,
    standard: point.standard,
    dollars: point.dollars,
    differenceUsd,
    differencePct: pct(differenceUsd),
    totalIncomeUsd: sum((r) => r.incomeUsd),
    totalExpensesUsd: sum((r) => r.expensesUsd),
    paychecks: sum((r) => r.paychecks),
    btcBought,
    ...constants,
    btcSold,
    btcStacked: btcBought - btcSold,
    realizedShortUsd: sum((r) => r.realizedShortUsd),
    realizedLongUsd: sum((r) => r.realizedLongUsd),
    unrealizedGainUsd: point.standard.btc * point.btcUsd - snap.costBasisUsd,
    costBasisUsd: snap.costBasisUsd,
    cashRanOutDay: upTo(flags.cashRanOutDay),
    btcRanOutDay: upTo(flags.btcRanOutDay),
    dollarsDebtDay: upTo(flags.dollarsDebtDay),
    taxesPaidUsd: sum((r) => r.taxesPaidUsd),
    btcSoldForTaxes: sum((r) => r.btcSoldForTaxes),
    taxOwedUsd: point.taxOwedUsd,
    owed: snap.owed,
    afterTaxNetWorthUsd: point.standardAfterTaxUsd,
    afterTaxDifferenceUsd,
    afterTaxDifferencePct: pct(afterTaxDifferenceUsd),
    projected: point.projected,
  };
}

/**
 * Events inside [startDay, endDay], grouped by day. Within a day, income
 * comes before expenses (a paycheck landing on a bill's day can pay it).
 */
const rank = (ev: CashFlowEvent) => (ev.kind === "income" ? 0 : 1);

function groupByDay(events: CashFlowEvent[], startDay: Day, endDay: Day): Map<Day, CashFlowEvent[]> {
  const sorted = [...events].sort((a, b) => a.day - b.day || rank(a) - rank(b));
  const byDay = new Map<Day, CashFlowEvent[]>();
  for (const ev of sorted) {
    if (ev.day < startDay || ev.day > endDay || !(ev.usd > 0)) continue;
    const list = byDay.get(ev.day);
    if (list) list.push(ev);
    else byDay.set(ev.day, [ev]);
  }
  return byDay;
}

/**
 * A paycheck arrives: repay any debt first, then convert the rest to BTC at
 * the day's close, creating a new lot. It never refills the cash buffer.
 * Returns the BTC bought.
 */
function receiveIncome(wallet: Wallet, usd: number, day: Day, btcUsd: number): number {
  if (wallet.cashUsd < 0) {
    const repay = Math.min(usd, -wallet.cashUsd);
    wallet.cashUsd += repay;
    usd -= repay;
  }
  return buyBtc(wallet, usd, day, btcUsd);
}

/** Convert `usd` to BTC at the day's close as a new lot (cost basis = dollars paid). Returns the BTC bought. */
function buyBtc(wallet: Wallet, usd: number, day: Day, btcUsd: number): number {
  if (usd <= DUST_USD) return 0;
  const btc = usd / btcUsd;
  wallet.lots.push({ acquiredDay: day, btc, costUsd: usd });
  wallet.btc += btc;
  return btc;
}

/**
 * A bill is due: pay from the cash buffer first, then sell BTC, and if even
 * that isn't enough, the rest becomes debt (negative cash).
 */
function payExpense(
  wallet: Wallet,
  usd: number,
  day: Day,
  btcUsd: number,
  selector: LotSelector,
): { soldBtc: number; debtUsd: number; sales: Sale[] } {
  // 1) Cash first (only what's actually there: debt can't pay bills).
  const fromCash = Math.min(Math.max(wallet.cashUsd, 0), usd);
  wallet.cashUsd -= fromCash;
  let due = usd - fromCash;
  if (due <= DUST_USD) return { soldBtc: 0, debtUsd: 0, sales: [] };

  // 2) Then BTC, at the day's close. Sell everything if that's not enough.
  const wanted = due / btcUsd;
  const sellAll = wanted >= wallet.btc - DUST_BTC;
  const sales = sellBtc(wallet, sellAll ? wallet.btc : wanted, day, btcUsd, selector);
  const soldBtc = sales.reduce((acc, s) => acc + s.btc, 0);
  due = sellAll ? Math.max(due - soldBtc * btcUsd, 0) : 0;

  // 3) Whatever is still unpaid becomes debt.
  const debtUsd = due > DUST_USD ? due : 0;
  wallet.cashUsd -= debtUsd;
  return { soldBtc, debtUsd, sales };
}

/** Sell `btc` from the wallet's lots, in the order the selector picks. */
function sellBtc(wallet: Wallet, btc: number, day: Day, btcUsd: number, selector: LotSelector): Sale[] {
  return takeLots(wallet, btc, day, btcUsd, selector).map((piece) => ({
    day,
    acquiredDay: piece.acquiredDay,
    btc: piece.btc,
    proceedsUsd: piece.btc * btcUsd,
    costUsd: piece.costUsd,
    term: day - piece.acquiredDay > LONG_TERM_AFTER_DAYS ? "long" : "short",
  }));
}

/** Remove `btc` from the wallet's lots, in the order the selector picks. Returns the pieces taken. */
function takeLots(wallet: Wallet, btc: number, day: Day, btcUsd: number, selector: LotSelector): Lot[] {
  const pieces: Lot[] = [];
  let remaining = btc;

  while (remaining > DUST_BTC && wallet.lots.length > 0) {
    const i = selector.nextLot(wallet.lots, { day, btcUsd });
    const lot = wallet.lots[i];
    const qty = Math.min(lot.btc, remaining);
    const costUsd = lot.costUsd * (qty / lot.btc); // the taken share of the lot's cost
    pieces.push({ acquiredDay: lot.acquiredDay, btc: qty, costUsd });

    lot.btc -= qty;
    lot.costUsd -= costUsd;
    if (lot.btc <= DUST_BTC) wallet.lots.splice(i, 1); // lot used up
    remaining -= qty;
  }

  // Recount from the lots (sales are rare, and this drops any floating-point dust).
  wallet.btc = wallet.lots.reduce((acc, lot) => acc + lot.btc, 0);
  return pieces;
}

/**
 * Assets taken without a sale (a bankruptcy trustee): buffer cash first,
 * then BTC worth up to the rest at the day's close. No gain or loss is
 * recorded for you (the bankruptcy estate is its own taxpayer).
 */
function surrenderAssets(
  wallet: Wallet,
  usd: number,
  day: Day,
  btcUsd: number,
  selector: LotSelector,
): { cashUsd: number; btc: number; costUsd: number } {
  const cashUsd = Math.min(Math.max(wallet.cashUsd, 0), usd);
  wallet.cashUsd -= cashUsd;
  const rest = usd - cashUsd;
  if (rest <= DUST_USD || wallet.btc <= DUST_BTC) return { cashUsd, btc: 0, costUsd: 0 };
  const wanted = Math.min(rest / btcUsd, wallet.btc);
  const pieces = takeLots(wallet, wanted >= wallet.btc - DUST_BTC ? wallet.btc : wanted, day, btcUsd, selector);
  return {
    cashUsd,
    btc: pieces.reduce((a, p) => a + p.btc, 0),
    costUsd: pieces.reduce((a, p) => a + p.costUsd, 0),
  };
}
