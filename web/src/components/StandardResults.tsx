/**
 * Results of the Bitcoin Standard calculator, per view:
 *
 *   history       headline net worth today (before and after tax), the
 *                 comparison with staying in dollars, the lot method that won,
 *                 charts, key totals, a year-by-year table and the model's
 *                 assumptions. The run has no projection (LabColumn), so all
 *                 of it is real prices.
 *   projections   where the projection ends up, the net worth chart through the
 *                 projection, the projection lab, the lot methods to the end,
 *                 holdings, and the projected years.
 *
 * Purely presentational: it only formats what the model computed
 * (lib/standard/model.ts + engine.ts). Rendered inside StandardCalculator
 * (estimates) and BankCalculator (real bank data), client components, so it
 * runs in the browser too. `source` only changes a few words ("paychecks" vs
 * "days with income") and the note on how cash flows are timed.
 */
import Link from "next/link";
import { useMemo } from "react";
import { Change } from "./Change";
import { HoldingsChart, type HoldingsChartPoint } from "./HoldingsChart";
import { type CompareLine, StandardChart, type StandardChartPoint } from "./StandardChart";
import { formatBtcAmount, formatDate, formatSats, formatUsd, formatUsdWhole, SATS_PER_BTC } from "@/lib/format";
import type { CalculatorInputs } from "@/lib/standard/calculator";
import { isoFromDay, SECONDS_PER_DAY, ymd } from "@/lib/standard/days";
import { finalAfterTax, type ModelRun } from "@/lib/standard/model";
import { shockLabel } from "@/lib/standard/lab";
import { SCENARIOS } from "@/lib/standard/projection";
import type { SimulationResult, Summary } from "@/lib/standard/types";

const dateOf = (day: number) => formatDate(isoFromDay(day));
/** e.g. "Oct 7" */
const monthDay = (day: number) =>
  new Date(day * SECONDS_PER_DAY * 1000).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
/** "+$1,234" / "-$1,234" */
const signedUsd = (usd: number) => (Math.round(usd) > 0 ? "+" : "") + formatUsdWhole(usd);
/** Taxes paid + still owed: the full tax cost of a run up to a summary. */
const totalTax = (s: Summary) => s.taxesPaidUsd + s.taxOwedUsd;

/** The input the results need besides the model run (the rest is in the summary). */
type ResultInputs = Pick<CalculatorInputs, "switchDay"> & Partial<Pick<CalculatorInputs, "savingRate">>;

export function StandardResults({
  view = "history",
  run,
  inputs,
  source = "estimates",
  lab,
  compare,
  benchmark,
}: {
  view?: "history" | "projections";
  run: ModelRun;
  inputs: ResultInputs;
  /** Where the income and expenses came from: the form, or imported bank transactions. */
  source?: "estimates" | "bank";
  /** The projection lab, shown under the net worth chart (Projections view). */
  lab?: React.ReactNode;
  /** Saved scenarios drawn on the net worth chart. */
  compare?: CompareLine[];
  /** The conventional-advice comparison (BenchmarkPanel), shown under the net worth chart. */
  benchmark?: React.ReactNode;
}) {
  const result = run.result;
  const s = result.summary;
  const taxed = run.taxed;

  // Chart points: net worth per day, in USD and in sats (at that day's close).
  const points = useMemo<StandardChartPoint[]>(
    () =>
      result.series.map((p) => ({
        time: p.day * SECONDS_PER_DAY,
        projected: p.projected,
        standardUsd: p.standard.netWorthUsd,
        afterTaxUsd: p.standardAfterTaxUsd,
        dollarsUsd: p.dollars.netWorthUsd,
        standardSats: (p.standard.netWorthUsd / p.btcUsd) * SATS_PER_BTC,
        afterTaxSats: (p.standardAfterTaxUsd / p.btcUsd) * SATS_PER_BTC,
        dollarsSats: (p.dollars.netWorthUsd / p.btcUsd) * SATS_PER_BTC,
      })),
    [result.series],
  );
  // What the Bitcoin Standard scenario holds each day: BTC and cash (the buffer, or debt).
  const holdings = useMemo<HoldingsChartPoint[]>(
    () =>
      result.series.map((p) => ({
        time: p.day * SECONDS_PER_DAY,
        projected: p.projected,
        btc: p.standard.btc,
        cashUsd: p.standard.cashUsd,
      })),
    [result.series],
  );

  const toSats = (usd: number) => (usd / s.btcUsd) * SATS_PER_BTC;
  const diff = taxed ? s.afterTaxDifferenceUsd : s.differenceUsd;
  const ahead = diff >= 0;

  if (view === "projections") {
    return (
      <div className="flex flex-col gap-6">
        {run.projection && result.projection ? (
          <ProjectionCard run={run} p={result.projection} taxed={taxed} savingRate={inputs.savingRate ?? null} />
        ) : (
          <section className="rounded-xl border border-dashed border-btc/50 bg-card p-4 text-sm sm:p-6">
            The projection is off (0 years). Set how many years to project in the lab below; today&apos;s results are in{" "}
            <Link href="/standard" className="text-btc hover:underline">
              History
            </Link>
            .
          </section>
        )}
        <Alerts result={result} />
        <StandardChart points={points} showAfterTax={taxed} compare={compare} />
        {benchmark}
        {lab}
        {result.projection && <LotMethodCard run={run} taxed={taxed} />}
        {result.projection && <HoldingsChart points={holdings} />}
        {result.projection && <YearTable result={result} taxed={taxed} future />}
        <Notes source={source} run={run} taxed={taxed} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Headline + comparison (today) */}
      <section className="rounded-xl border border-btc/50 bg-card p-4 sm:p-6">
        <p className="text-sm text-muted">Your net worth today on a Bitcoin Standard</p>
        <p className="mt-1 font-mono text-4xl font-semibold break-all text-btc sm:text-5xl">
          {formatUsdWhole(s.standard.netWorthUsd)}
        </p>
        <p className="mt-2 font-mono text-sm">
          {formatBtcAmount(toSats(s.standard.netWorthUsd) / SATS_PER_BTC)} ={" "}
          {formatSats(toSats(s.standard.netWorthUsd))}
        </p>
        <p className="mt-1 text-xs text-muted">
          {formatBtcAmount(s.standard.btc, 4)} held + {formatUsdWhole(s.standard.cashUsd)} cash · BTC{" "}
          {formatUsd(s.btcUsd)} on {dateOf(s.endDay)}
        </p>
        {taxed && <AfterTax summary={s} />}

        <div className="mt-5 grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
          <div>
            <p className="text-sm text-muted">Staying in dollars</p>
            <p className="font-mono text-2xl">{formatUsdWhole(s.dollars.netWorthUsd)}</p>
            <p className="font-mono text-xs text-muted">{formatSats(toSats(s.dollars.netWorthUsd))}</p>
          </div>
          <div>
            <p className="text-sm text-muted">Bitcoin Standard vs dollars{taxed ? ", after tax" : ""}</p>
            <p className={`font-mono text-2xl ${ahead ? "text-up" : "text-down"}`}>{signedUsd(diff)}</p>
            <p className="text-xs">
              <Change value={taxed ? s.afterTaxDifferencePct : s.differencePct} />{" "}
              <span className="text-muted">{ahead ? "ahead" : "behind"}</span>
              {taxed && <span className="text-muted"> · before tax {signedUsd(s.differenceUsd)}</span>}
            </p>
          </div>
        </div>
      </section>

      <Alerts result={result} />


      <LotMethodCard run={run} taxed={taxed} />

      <StandardChart points={points} showAfterTax={taxed} compare={compare} />

      {benchmark}

      <HoldingsChart points={holdings} />


      {/* Key totals (up to today) */}
      <section className="rounded-xl border border-line bg-card p-4 sm:p-6">
        <h2 className="text-lg font-semibold">
          Since {dateOf(inputs.switchDay)}
          {result.projection && <span className="text-sm font-normal text-muted"> (to today)</span>}
        </h2>
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-4 text-sm sm:grid-cols-3">
          <Stat
            label="Income converted to BTC"
            value={formatUsdWhole(s.totalIncomeUsd)}
            sub={source === "bank" ? `${s.paychecks} days with income` : `${s.paychecks} paychecks`}
          />
          <Stat
            label="Cash converted at the switch"
            value={formatUsdWhole(s.convertedAtSwitchUsd)}
            sub={
              s.convertedAtSwitchBtc > 0
                ? `→ ${formatBtcAmount(s.convertedAtSwitchBtc, 4)}, kept ${formatUsdWhole(s.startBufferUsd)} as cash`
                : `kept ${formatUsdWhole(s.startBufferUsd)} as cash`
            }
          />
          <Stat label="Total expenses" value={formatUsdWhole(s.totalExpensesUsd)} />
          <Stat
            label="Sats stacked (net)"
            value={formatSats(s.btcStacked * SATS_PER_BTC)}
            sub={`bought ${formatBtcAmount(s.btcBought, 4)}, incl. the switch`}
          />
          <Stat
            label="BTC sold"
            value={formatBtcAmount(s.btcSold, 4)}
            sub={s.btcSoldForTaxes > 0 ? `${formatBtcAmount(s.btcSoldForTaxes, 4)} of it for taxes` : "for expenses"}
          />
          <Stat label="Realized gains, short term" value={formatUsdWhole(s.realizedShortUsd)} sub="held ≤ 365 days" />
          <Stat label="Realized gains, long term" value={formatUsdWhole(s.realizedLongUsd)} sub="held > 365 days" />
          {taxed && (
            <>
              <Stat label="Capital gains tax paid" value={formatUsdWhole(s.taxesPaidUsd)} sub="each April 15, net of loss savings" />
              <Stat label="Tax owed now" value={formatUsdWhole(s.taxOwedUsd)} sub="not paid yet; see above" />
            </>
          )}
          <Stat
            label="Unrealized gain"
            value={formatUsdWhole(s.unrealizedGainUsd)}
            sub={`on a cost basis of ${formatUsdWhole(s.costBasisUsd)}`}
          />
          <Stat
            label={s.startBufferUsd > 0 ? "Cash buffer ran out" : "First BTC sold for bills"}
            value={s.cashRanOutDay === null ? "Never" : dateOf(s.cashRanOutDay)}
            sub={
              s.cashRanOutDay === null ? "no BTC was sold" : s.startBufferUsd > 0 ? "then BTC paid the bills" : "no cash buffer"
            }
          />
        </dl>
      </section>

      <YearTable result={result} taxed={taxed} />

      <Notes source={source} run={run} taxed={taxed} />
    </div>
  );
}

/** "After tax: $X" and what's owed, e.g. "$1,234 for 2026 so far, due Apr 15, 2027". */
function AfterTax({ summary: s }: { summary: Summary }) {
  const owed = s.owed.filter((o) => Math.round(o.usd) !== 0);
  return (
    <p className="mt-3 text-sm">
      <span className="text-muted">After tax: </span>
      <span className="font-mono text-base text-white">{formatUsdWhole(s.afterTaxNetWorthUsd)}</span>
      {owed.length > 0 && (
        <span className="block text-xs text-muted sm:inline">
          {" "}
          (
          {owed
            .map(
              (o) =>
                `${o.usd < 0 ? `plus a ${formatUsdWhole(-o.usd)} loss saving` : `minus ${formatUsdWhole(o.usd)} tax`} for ${o.year}${
                  o.accrued ? " so far, accrued" : ""
                }, due ${dateOf(o.dueDay)}`,
            )
            .join("; ")}
          )
        </span>
      )}
    </p>
  );
}

/** Which lot method was used and, with "Best", what it gained over the other. */
function LotMethodCard({ run, taxed }: { run: ModelRun; taxed: boolean }) {
  const name = run.method.toUpperCase();
  const compared = run.compared;
  const atEnd = (r: SimulationResult) => r.projection ?? r.summary;
  const projected = !!run.result.projection;

  let verdict: React.ReactNode = null;
  if (compared) {
    const winner = compared[run.method as "fifo" | "hifo"];
    const loser = run.method === "hifo" ? compared.fifo : compared.hifo;
    const loserName = run.method === "hifo" ? "FIFO" : "HIFO";
    const gain = finalAfterTax(winner) - finalAfterTax(loser);
    const taxSaved = totalTax(atEnd(loser)) - totalTax(atEnd(winner));
    verdict =
      Math.round(gain) === 0 ? (
        <>FIFO and HIFO end the same{taxed ? "" : " (no taxes to save)"}, so FIFO is used: it needs no special records.</>
      ) : (
        <>
          <span className="text-btc">{name}</span> ends <span className="font-mono text-up">{formatUsdWhole(gain)}</span> higher
          after tax than {loserName}
          {projected ? ` by ${dateOf(atEnd(winner).endDay)}` : ""} and{" "}
          {taxSaved >= 0 ? (
            <>
              saves <span className="font-mono">{formatUsdWhole(taxSaved)}</span> in taxes
            </>
          ) : (
            <>
              pays <span className="font-mono">{formatUsdWhole(-taxSaved)}</span> more tax
            </>
          )}
          .
        </>
      );
  }

  return (
    <section className="rounded-xl border border-line bg-card p-4 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">
          Lot method: <span className="text-btc">{name}</span>
          {run.requested === "best" && <span className="ml-2 rounded bg-line px-1.5 py-0.5 text-xs font-medium text-muted">Best</span>}
        </h2>
        {!taxed && <p className="text-xs text-muted">Taxes are off: the method only changes the cost basis.</p>}
      </div>
      {verdict && <p className="mt-2 text-sm">{verdict}</p>}
      {compared && (
        <div className="mt-3 -mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          <table className="w-full min-w-[26rem] text-right font-mono text-sm">
            <thead className="font-sans text-xs text-muted">
              <tr className="border-b border-line">
                <th className="py-1.5 pr-2 text-left font-medium">Method</th>
                <th className="px-2 py-1.5 font-medium">After tax today</th>
                {projected && <th className="px-2 py-1.5 font-medium">After tax, end</th>}
                <th className="py-1.5 pl-2 font-medium">Taxes{projected ? " to the end" : ""}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {(["fifo", "hifo"] as const).map((m) => {
                const r = compared[m];
                return (
                  <tr key={m} className={m === run.method ? "text-white" : "text-muted"}>
                    <td className="py-1.5 pr-2 text-left">
                      {m.toUpperCase()}
                      {m === run.method && <span className="ml-1 font-sans text-xs text-btc">✓ used</span>}
                    </td>
                    <td className="px-2 py-1.5">{formatUsdWhole(r.summary.afterTaxNetWorthUsd)}</td>
                    {projected && <td className="px-2 py-1.5">{formatUsdWhole(atEnd(r).afterTaxNetWorthUsd)}</td>}
                    <td className="py-1.5 pl-2">{formatUsdWhole(totalTax(atEnd(r)))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-3 text-xs text-muted">
        FIFO (oldest first) is the IRS default. Using HIFO (highest cost first) or LIFO requires specific
        identification: records, kept when you sell, of exactly which lot each sale came from (for digital assets,
        tracked per wallet or account). Not tax advice.
      </p>
    </section>
  );
}

/** Where the projection ends up, with its assumptions spelled out. */
function ProjectionCard({ run, p, taxed, savingRate }: { run: ModelRun; p: Summary; taxed: boolean; savingRate: number | null }) {
  const proj = run.projection!;
  const scenario = SCENARIOS.find((x) => x.key === proj.scenario)!;
  const diff = taxed ? p.afterTaxDifferenceUsd : p.differenceUsd;
  const pct = (x: number) => `${Math.round(x * 1000) / 10}%`;
  const typed = Object.keys(proj.overrides ?? {}).filter((y) => Number(y) <= ymd(proj.endDay).year).length;
  const factor = proj.expenseFactor ?? 1;
  const extras = [
    proj.shock ? shockLabel(proj.shock) : "",
    Math.abs(factor - 1) > 1e-9 ? `expenses ${factor > 1 ? "+" : "−"}${pct(Math.abs(factor - 1))}` : "",
    typed ? `${typed} typed ${typed === 1 ? "price" : "prices"}` : "",
  ].filter(Boolean);
  return (
    <section className="rounded-xl border border-dashed border-btc/50 bg-card p-4 sm:p-6">
      <p className="text-sm text-muted">
        Projected in {proj.years} {proj.years === 1 ? "year" : "years"}, on {dateOf(p.endDay)} ·{" "}
        <span className="text-white">{scenario.label}</span> scenario ({proj.scenario === "cycle" ? "trend " : ""}
        {pct(proj.cagr)}/yr)
        {extras.length > 0 && <span className="text-white"> · {extras.join(" · ")}</span>} ·{" "}
        <a href="#lab" className="text-btc hover:underline">
          ✎ edit assumptions
        </a>
      </p>
      <div className="mt-3 grid gap-4 sm:grid-cols-3">
        <div>
          <p className="text-xs text-muted">Bitcoin Standard{taxed ? ", after tax" : ""}</p>
          <p className="font-mono text-2xl text-btc">{formatUsdWhole(taxed ? p.afterTaxNetWorthUsd : p.standard.netWorthUsd)}</p>
          <p className="font-mono text-xs text-muted">
            {formatBtcAmount(p.standard.btc, 4)} + {formatUsdWhole(p.standard.cashUsd)} cash
            {taxed ? ` · before tax ${formatUsdWhole(p.standard.netWorthUsd)}` : ""}
          </p>
        </div>
        <div>
          <p className="text-xs text-muted">Staying in dollars</p>
          <p className="font-mono text-2xl">{formatUsdWhole(p.dollars.netWorthUsd)}</p>
          <p className={`font-mono text-xs ${diff >= 0 ? "text-up" : "text-down"}`}>
            {signedUsd(diff)} {diff >= 0 ? "ahead" : "behind"} on a Bitcoin Standard
          </p>
        </div>
        <div>
          <p className="text-xs text-muted">Assumed BTC price</p>
          <p className="font-mono text-2xl">{formatUsdWhole(proj.endPriceUsd)}</p>
          <p className="text-xs text-muted">
            raise {pct(proj.raise)}/yr ·{" "}
            {savingRate === null ? `expenses +${pct(proj.inflation)}/yr` : `saving ${pct(savingRate)} of income`}
          </p>
        </div>
      </div>
      <p className="mt-3 text-xs text-muted">
        Assumptions, not forecasts: BTC&apos;s future price is unknown and could be far lower (or higher) than any of
        these paths.
        {proj.scenario === "cycle" &&
          " The 4-year cycle is a stylized pattern of past halvings, repeated mechanically; nothing guarantees it continues."}{" "}
        Taxes, the lot method and the buffer rules apply in the projection too; tax brackets after 2026 grow with
        expense inflation.
      </p>
    </section>
  );
}

/** Warnings worth reading before the numbers: running out of BTC, or into debt. */
function Alerts({ result }: { result: SimulationResult }) {
  const s = result.summary;
  const p = result.projection;
  const items: { tone: "bad" | "info"; text: string }[] = [];
  if (s.btcRanOutDay !== null) {
    items.push({
      tone: "bad",
      text: `Your BTC ran out on ${dateOf(s.btcRanOutDay)}: expenses were larger than your income and savings. The shortfall is counted as debt (negative cash), repaid from later paychecks.`,
    });
  } else if (s.cashRanOutDay !== null && s.startBufferUsd > 0) {
    items.push({
      tone: "info",
      text: `Your cash buffer ran out on ${dateOf(s.cashRanOutDay)}. From then on, expenses were paid by selling BTC.`,
    });
  }
  if (s.btcRanOutDay === null && p?.btcRanOutDay != null) {
    items.push({
      tone: "bad",
      text: `In the projection, your BTC runs out on ${dateOf(p.btcRanOutDay)}: future expenses outgrow your income. After that, the shortfall is counted as debt.`,
    });
  }
  const dollarsDebt = s.dollarsDebtDay ?? p?.dollarsDebtDay ?? null;
  if (dollarsDebt !== null) {
    items.push({
      tone: "info",
      text: `Staying in dollars, your cash ${s.dollarsDebtDay !== null ? "would have gone" : "would go"} negative on ${dateOf(dollarsDebt)}.`,
    });
  }
  if (items.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      {items.map((item) => (
        <p
          key={item.text}
          className={`rounded-lg border px-4 py-3 text-sm ${
            item.tone === "bad" ? "border-down/50 bg-down/10 text-white" : "border-line text-muted"
          }`}
        >
          {item.text}
        </p>
      ))}
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div>
      <dt className="text-muted">{label}</dt>
      <dd className="mt-0.5 font-mono text-base break-words">{value}</dd>
      {sub && <dd className="text-xs text-muted">{sub}</dd>}
    </div>
  );
}

/**
 * One row per calendar year (this year split at today when projecting), values at the row's last day.
 * `future`: the projected rows only, after today's (the starting point).
 */
function YearTable({ result, taxed, future = false }: { result: SimulationResult; taxed: boolean; future?: boolean }) {
  const lastReal = result.years.findLastIndex((r) => !r.projected);
  const rows = future ? result.years.filter((r, i) => r.projected || i === lastReal) : result.years;
  return (
    <section className="rounded-xl border border-line bg-card p-4 sm:p-6">
      <h2 className="text-lg font-semibold">{future ? "Projected years" : "Year by year"}</h2>
      <p className="mt-1 text-xs text-muted">
        Bitcoin Standard holdings at the end of each year (or today, for this year); &ldquo;In dollars&rdquo; is the
        baseline&apos;s net worth. BTC bought includes the starting cash converted on the switch date.
        {taxed &&
          " Taxes paid: paid that year on April 15 (for the year before). Tax owed: on that year's gains, due next April 15. Negative = a saving from the $3,000 loss offset."}
        {future
          ? " Starting from today (real prices), then the projected years (assumed prices, in italics). Earlier years are in History."
          : result.projection && " Projected rows (made-up prices) are in italics."}
      </p>
      {/* Scrolls sideways on small screens instead of squeezing the columns. */}
      <div className="mt-3 -mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
        <table className={`w-full text-right font-mono text-sm ${taxed ? "min-w-[52rem]" : "min-w-[36rem]"}`}>
          <thead className="font-sans text-xs text-muted">
            <tr className="border-b border-line">
              <th className="py-2 pr-2 text-left font-medium">Year</th>
              <th className="px-2 py-2 font-medium">BTC held</th>
              <th className="px-2 py-2 font-medium">Cash</th>
              <th className="px-2 py-2 font-medium">Net worth</th>
              {taxed && <th className="px-2 py-2 font-medium">After tax</th>}
              <th className="px-2 py-2 font-medium">In dollars</th>
              <th className="px-2 py-2 font-medium">BTC bought</th>
              <th className="px-2 py-2 font-medium">BTC sold</th>
              <th className={`py-2 font-medium ${taxed ? "px-2" : "pl-2"}`}>Realized gain</th>
              {taxed && <th className="px-2 py-2 font-medium">Taxes paid</th>}
              {taxed && <th className="py-2 pl-2 font-medium">Tax owed</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((row) => {
              const { month, date } = ymd(row.endDay);
              const start = ymd(row.startDay);
              const fullEnd = month === 11 && date === 31;
              const fullStart = start.month === 0 && start.date === 1;
              const label = !fullEnd ? `to ${monthDay(row.endDay)}` : !fullStart ? `from ${monthDay(row.startDay)}` : null;
              return (
                <tr key={`${row.year}-${row.startDay}`} className={row.projected ? "bg-btc/[0.03] italic" : ""}>
                  <td className="py-2 pr-2 text-left">
                    {row.year}
                    {label && <span className="block font-sans text-xs text-muted not-italic">{label}</span>}
                    {row.projected && <span className="block font-sans text-xs text-btc/80 not-italic">projected</span>}
                  </td>
                  <td className="px-2 py-2">{formatBtcAmount(row.standard.btc, 4)}</td>
                  <td className="px-2 py-2">{formatUsdWhole(row.standard.cashUsd)}</td>
                  <td className="px-2 py-2 text-btc">{formatUsdWhole(row.standard.netWorthUsd)}</td>
                  {taxed && <td className="px-2 py-2">{formatUsdWhole(row.afterTaxNetWorthUsd)}</td>}
                  <td className="px-2 py-2 text-muted">{formatUsdWhole(row.dollars.netWorthUsd)}</td>
                  <td className="px-2 py-2">{formatBtcAmount(row.btcBought, 4)}</td>
                  <td className="px-2 py-2">{formatBtcAmount(row.btcSold, 4)}</td>
                  <td className={`py-2 ${taxed ? "px-2" : "pl-2"}`}>{formatUsdWhole(row.realizedShortUsd + row.realizedLongUsd)}</td>
                  {taxed && <td className="px-2 py-2">{formatUsdWhole(row.taxesPaidUsd)}</td>}
                  {taxed && <td className="py-2 pl-2">{formatUsdWhole(row.taxOwedUsd)}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** The model's assumptions, in plain words. */
function Notes({ source, run, taxed }: { source: "estimates" | "bank"; run: ModelRun; taxed: boolean }) {
  return (
    <section className="flex flex-col gap-1.5 text-xs text-muted">
      {source === "bank" ? (
        <p>
          Your real transactions, added up per day: each day&apos;s income is converted to BTC at that day&apos;s
          closing price (Coinbase BTC-USD daily close, UTC), and each day&apos;s expenses are paid the day they
          posted. The switch date is the first day of your bank data.
          {run.projection && " The projection continues with one income and one expense a month (your average month, editable)."}
        </p>
      ) : (
        <p>
          Income is converted to BTC on each payday at that day&apos;s closing price (Coinbase BTC-USD daily close,
          UTC). Paydays start on the switch date; expenses are paid monthly on the same day of the month, starting
          one month after the switch.
        </p>
      )}
      <p>
        On the switch date, your starting cash above the cash buffer is converted to BTC at that day&apos;s close (cost
        basis = that close). The buffer is one-time: paychecks repay any debt, then go entirely into BTC, never back
        into the buffer. Staying in dollars keeps all the starting cash as cash.
      </p>
      <p>*Cash in your buffer is spent before BTC.</p>
      <p>
        *Tax cost basis uses the lot method shown above ({run.method.toUpperCase()}
        {run.requested === "best" ? ", picked by Best: the higher after-tax result of FIFO and HIFO" : ""}). Gains count
        as short term when the BTC was held 365 days or less, long term after that. Starting BTC counts as bought on
        the switch date.
      </p>
      {taxed ? (
        <p>
          Taxes: only BTC sales are taxed (your income is already take-home). Each year, gains and losses are netted
          as on Schedule D; short-term gains are taxed at your ordinary rate on top of your other taxable income,
          long-term at 0/15/20%, plus the 3.8% NIIT and your state rate if chosen. A net loss offsets up to $3,000 of
          other income (counted as a saving, converted to BTC) and the rest carries forward. The bill is paid on
          April 15 of the next year by selling BTC (buffer cash first); that sale&apos;s gains count in the year it
          happens. &ldquo;After tax&rdquo; subtracts tax owed but not yet paid; unrealized gains are not taxed. Federal
          brackets 2015-2026 are the IRS tables; later years reuse 2026 grown with expense inflation. Not modelled:
          deductions, AMT, credits, state loss rules. Staying in dollars pays no capital gains tax.
        </p>
      ) : (
        <p>Taxes are off: no capital gains tax is computed.</p>
      )}
      <p>If BTC runs out, unpaid expenses are tracked as debt and repaid from the next paychecks.</p>
      <p className="text-white/70">
        Not financial or tax advice. Uses historical BTC daily closes{run.projection ? " and, after today, assumed prices" : ""}; ignores
        fees and slippage.
      </p>
    </section>
  );
}
