"use client";

/**
 * "Conventional advice vs bitcoin": the same dollars saved every month
 * (15% of income, the share Dave Ramsey's Baby Step 4 suggests investing for
 * retirement, or a typed amount) put into an S&P 500 index fund vs into
 * bitcoin, next to the user's own bitcoin-standard plan.
 *
 *   History view      real prices: end values in USD and sats, the deepest
 *                     fall and the worst 12 months, taxes if sold today.
 *   Projections view  the bear / base / bull bitcoin paths (the lab's
 *                     scenarios) against an assumed stock return (default 7%).
 *
 * All the maths is in lib/standard/benchmark.ts and benchmarkRun.ts (tested);
 * it runs here, on the main thread: a few milliseconds.
 */
import { useMemo } from "react";
import { formatBtcAmount, formatSats, formatUsdWhole } from "@/lib/format";
import { type BenchmarkResult, realizedCagr } from "@/lib/standard/benchmark";
import { benchmarkTable, type BenchValues, type PlanLine, parseBench, planLine, projectionRows, taxFor } from "@/lib/standard/benchmarkRun";
import { isoFromDay, ymd } from "@/lib/standard/days";
import type { JobSource } from "@/lib/standard/labRun";
import { historyOnly, type ModelRun } from "@/lib/standard/model";
import { parseSettings, type SettingsValues } from "@/lib/standard/settings";
import { useDebounced, Field } from "./StandardForm";
import { Segmented } from "./StandardSettings";
import { useStandard } from "./StandardProvider";

const MONO = "font-mono tabular-nums";
const pct = (x: number | null | undefined, digits = 0) =>
  x == null || !Number.isFinite(x) ? "n/a" : `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x * 100).toFixed(digits)}%`;
const monthLabel = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", year: "numeric" });

function Num({ id, label, value, onChange, invalid, suffix, prefix }: { id: string; label: string; value: string; onChange: (v: string) => void; invalid: boolean; suffix?: string; prefix?: string }) {
  return (
    <div className="relative w-full">
      {prefix && <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted">{prefix}</span>}
      <input
        id={id}
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        inputMode="decimal"
        autoComplete="off"
        aria-invalid={invalid}
        className={`w-full rounded-lg border bg-bg py-2 font-mono focus:ring-2 focus:ring-btc focus:outline-none ${prefix ? "pl-7" : "pl-3"} ${suffix ? "pr-8" : "pr-3"} ${invalid ? "border-down" : "border-line"}`}
      />
      {suffix && <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-muted">{suffix}</span>}
    </div>
  );
}

export function BenchmarkPanel({
  view,
  run,
  source,
  settingsValues,
  idPrefix,
}: {
  view: "history" | "projections";
  run: ModelRun;
  source: JobSource;
  settingsValues: SettingsValues;
  idPrefix: string;
}) {
  const { prices, sp500, bench, setBench } = useStandard();
  const set = <K extends keyof BenchValues>(k: K, v: BenchValues[K]) => setBench((b) => ({ ...b, [k]: v }));
  const { parsed, errors } = parseBench(bench);
  const debouncedBench = useDebounced(bench, 150);
  const debouncedSettings = useDebounced(settingsValues, 250);
  const today = prices.lastDay;
  const baseYear = ymd(today).year;

  const history = useMemo(() => {
    if (view !== "history") return null;
    const { parsed: b } = parseBench(debouncedBench);
    const { settings } = parseSettings(debouncedSettings);
    if (!b || !settings || sp500.length === 0) return null;
    const table = benchmarkTable({ source, bench: b, prices, today, endDay: today, sp500, tax: taxFor(historyOnly(settings), baseYear), growth: null });
    return table && { table, plan: planLine("Your bitcoin-standard plan", run), dollars: planLine("Staying in dollars", run, "dollars") };
  }, [view, debouncedBench, debouncedSettings, source, prices, today, sp500, baseYear, run]);

  const projected = useMemo(() => {
    if (view !== "projections") return null;
    const { parsed: b } = parseBench(debouncedBench);
    if (!b || sp500.length === 0) return null;
    return projectionRows({ source, settingsValues: debouncedSettings, bench: b, prices, sp500 });
  }, [view, debouncedBench, debouncedSettings, source, prices, sp500]);

  const cagr = useMemo(() => (parsed ? { price: realizedCagr(sp500, 0), withDividends: realizedCagr(sp500, parsed.dividendYield) } : null), [sp500, parsed]);
  const taxed = settingsValues.taxMode !== "none";
  const id = (s: string) => `${idPrefix}-bench-${s}`;

  return (
    <section className="rounded-xl border border-line bg-card p-4 sm:p-6" aria-labelledby={id("h")}>
      <h2 id={id("h")} className="text-lg font-semibold">
        Conventional advice vs bitcoin
      </h2>
      <p className="mt-1 max-w-3xl text-sm text-muted">
        The same dollars, saved every month, in an S&amp;P 500 index fund or in bitcoin. A common rule of thumb (Dave Ramsey&apos;s
        &ldquo;Baby Step 4&rdquo;) is to invest 15% of household income for retirement; this compares where those dollars would
        end up, without recommending either. Your income here is take-home, so 15% of it is less than 15% of gross pay.
      </p>

      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <span className="text-sm font-medium" id={id("mode")}>
            Amount invested each month
          </span>
          <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3">
            <Segmented
              label="How the monthly amount is set"
              cols="grid-cols-2"
              value={bench.mode}
              onChange={(m) => set("mode", m)}
              options={[
                { value: "percent", label: "% of income" },
                { value: "fixed", label: "Fixed $" },
              ]}
            />
            {bench.mode === "percent" ? (
              <Num id={id("percent")} label="Percent of income invested each month" value={bench.percent} onChange={(v) => set("percent", v)} invalid={!!errors.percent} suffix="%" />
            ) : (
              <Num id={id("fixed")} label="Dollars invested each month" value={bench.fixed} onChange={(v) => set("fixed", v)} invalid={!!errors.fixed} prefix="$" />
            )}
          </div>
          {(errors.percent || errors.fixed) && <p className="text-xs text-down">{errors.percent ?? errors.fixed}</p>}
        </div>
        {view === "history" ? (
          <Field id={id("div")} label="Assumed dividend yield" hint="Reinvested, a year. The S&P 500 price index leaves dividends out." error={errors.dividendYield}>
            <Num id={id("div")} label="Assumed dividend yield, percent a year" value={bench.dividendYield} onChange={(v) => set("dividendYield", v)} invalid={!!errors.dividendYield} suffix="%" />
          </Field>
        ) : (
          <Field id={id("ret")} label="Stock return, a year" hint="Nominal, total return. An assumption, not a forecast." error={errors.stockReturn}>
            <Num id={id("ret")} label="Stock return, percent a year" value={bench.stockReturn} onChange={(v) => set("stockReturn", v)} invalid={!!errors.stockReturn} suffix="%" />
          </Field>
        )}
        {cagr && (
          <div className="flex flex-col gap-1.5 text-xs text-muted">
            <span className="text-sm font-medium text-white">S&amp;P 500, realized</span>
            {cagr.price ? (
              <span>
                {pct(cagr.price.cagr, 1)} a year as a price index, {monthLabel(isoFromDay(cagr.price.from))} to {monthLabel(isoFromDay(cagr.price.to))}
                {cagr.withDividends && <>; about {pct(cagr.withDividends.cagr, 1)} with the assumed dividends</>}.
              </span>
            ) : (
              <span>Not enough data.</span>
            )}
          </div>
        )}
      </div>

      {sp500.length === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed border-line p-4 text-sm text-muted">The S&amp;P 500 history isn&apos;t available right now, so the comparison can&apos;t be drawn.</p>
      ) : !parsed ? (
        <p className="mt-4 rounded-lg border border-dashed border-down/50 p-4 text-sm">Fix the highlighted fields to see the comparison.</p>
      ) : view === "history" ? (
        history ? (
          <HistoryTable h={history} taxed={taxed} />
        ) : (
          <p className="mt-4 rounded-lg border border-dashed border-line p-4 text-sm text-muted" role="status">
            Calculating…
          </p>
        )
      ) : projected && projected.length > 0 ? (
        <ProjectionTable rows={projected} stockReturn={parsed.stockReturn} taxed={taxed} />
      ) : (
        <p className="mt-4 rounded-lg border border-dashed border-line p-4 text-sm text-muted">Turn the projection on (years &gt; 0) to compare the three price paths.</p>
      )}

      <ul className="mt-4 flex max-w-4xl list-disc flex-col gap-1 pl-5 text-xs text-muted">
        <li>
          Stocks: the S&amp;P 500 price index (FRED, one value per month, from July 2015) plus the assumed dividends; real funds also charge small fees, not modeled.
          Bitcoin: each day&apos;s close. Both are bought in full on the same day of every month, from the switch date, and held.
        </li>
        <li>
          Worst drop = the deepest fall of the portfolio from its previous high; worst 12 months = the worst 12-month price change of the asset. Both use one
          sample a month, so they understate bitcoin&apos;s day-to-day swings.
        </li>
        <li>
          {taxed
            ? "After tax = the tax if everything were sold on the last day, with this calculator's capital gains settings (lots held up to a year are short term). Dividend taxes aren't modeled."
            : "Taxes are off, so everything is pre-tax."}{" "}
          Your plan&apos;s row is the calculator&apos;s own run: it also pays your expenses, so it isn&apos;t the same dollars as the two rows above.
        </li>
        <li>Past results don&apos;t predict the future; bitcoin has fallen 70-80% more than once. Not financial advice.</li>
      </ul>
    </section>
  );
}

function Cell({ r, plan, taxed }: { r?: BenchmarkResult; plan?: PlanLine | null; taxed: boolean }) {
  const usd = r ? r.endValueUsd : plan?.endUsd;
  const sats = r ? r.endValueSats : plan?.endSats;
  const btc = r ? r.endValueBtc : plan?.endBtc;
  if (usd == null || sats == null || btc == null) return <span className="text-muted">n/a</span>;
  return (
    <>
      <span className={`${MONO} block text-base`}>{formatUsdWhole(usd)}</span>
      <span className={`${MONO} block text-xs text-muted`}>
        {formatBtcAmount(btc, Math.abs(btc) >= 1 ? 2 : 4)} · {formatSats(sats)}
      </span>
      {r && taxed && r.afterTaxUsd != null && <span className={`${MONO} block text-xs text-muted`}>{formatUsdWhole(r.afterTaxUsd)} after tax</span>}
    </>
  );
}

function HistoryTable({ h, taxed }: { h: { table: NonNullable<ReturnType<typeof benchmarkTable>>; plan: PlanLine | null; dollars: PlanLine | null }; taxed: boolean }) {
  const { table: t } = h;
  const rows: { name: string; sub: string; r?: BenchmarkResult; plan?: PlanLine | null; putIn?: number }[] = [
    { name: "S&P 500 index fund", sub: "monthly, held", r: t.stocks, putIn: t.stocks.contributedUsd },
    { name: "Bitcoin", sub: "the same dollars, same days", r: t.bitcoin, putIn: t.bitcoin.contributedUsd },
    { name: "Your bitcoin-standard plan", sub: taxed ? "net worth, after tax" : "net worth", plan: h.plan },
    { name: "Staying in dollars", sub: "net worth", plan: h.dollars },
  ];
  return (
    <div className="mt-4">
      <p className="text-sm text-muted">
        {formatUsdWhole(t.firstMonthlyUsd)} in the first month, {t.stocks.contributions} months from {monthLabel(isoFromDay(t.startDay))} to {monthLabel(isoFromDay(t.endDay))}.
        {t.startNote && <span className="text-amber-300/80"> {t.startNote}</span>}
      </p>
      <div className="mt-2 overflow-x-auto rounded-lg border border-line">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="text-xs text-muted">
            <tr className="border-b border-line">
              <th scope="col" className="px-3 py-2 font-medium">
                Where the money goes
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Put in
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Worth today (USD · ₿ · sats)
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Worst drop
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Worst 12 months
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((row) => {
              const dd = row.r ? row.r.maxDrawdown : row.plan?.maxDrawdown;
              const w = row.r ? row.r.worst12 : row.plan?.worst12;
              return (
                <tr key={row.name} className="align-top">
                  <th scope="row" className="px-3 py-2 font-medium">
                    {row.name}
                    <span className="block text-xs font-normal text-muted">{row.sub}</span>
                  </th>
                  <td className={`${MONO} px-3 py-2 text-right`}>{row.putIn != null ? formatUsdWhole(row.putIn) : <span className="text-muted">–</span>}</td>
                  <td className="px-3 py-2 text-right">
                    <Cell r={row.r} plan={row.plan} taxed={taxed} />
                  </td>
                  <td className={`${MONO} px-3 py-2 text-right ${dd ? "text-down" : ""}`}>{dd == null ? "n/a" : pct(dd)}</td>
                  <td className={`${MONO} px-3 py-2 text-right ${w && w.change < 0 ? "text-down" : ""}`}>{w ? pct(w.change) : "n/a"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ProjectionTable({ rows, stockReturn, taxed }: { rows: NonNullable<ReturnType<typeof projectionRows>>; stockReturn: number; taxed: boolean }) {
  const first = rows[0].table;
  return (
    <div className="mt-4">
      <p className="text-sm text-muted">
        To {monthLabel(isoFromDay(first.endDay))}: the same monthly amount (from {formatUsdWhole(first.firstMonthlyUsd)}, growing with your raise when it&apos;s a % of income),
        stocks at {pct(stockReturn, 1)} a year, bitcoin on each scenario&apos;s path. Assumptions, not forecasts.
      </p>
      <div className="mt-2 overflow-x-auto rounded-lg border border-line">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="text-xs text-muted">
            <tr className="border-b border-line">
              <th scope="col" className="px-3 py-2 font-medium">
                Bitcoin path
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                S&amp;P 500 index fund
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Bitcoin, same dollars
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Your plan{taxed ? " (after tax)" : ""}
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Worst drop: stocks / bitcoin
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((r) => (
              <tr key={r.scenario} className="align-top">
                <th scope="row" className="px-3 py-2 font-medium">
                  {r.label}
                  <span className="block text-xs font-normal text-muted">{pct(r.cagr)} a year</span>
                </th>
                <td className="px-3 py-2 text-right">
                  <Cell r={r.table.stocks} taxed={taxed} />
                </td>
                <td className="px-3 py-2 text-right">
                  <Cell r={r.table.bitcoin} taxed={taxed} />
                </td>
                <td className="px-3 py-2 text-right">
                  <Cell plan={r.plan} taxed={false} />
                </td>
                <td className={`${MONO} px-3 py-2 text-right text-down`}>
                  {pct(r.table.stocks.maxDrawdown)} / {pct(r.table.bitcoin.maxDrawdown)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-muted">Total put in on each path: {formatUsdWhole(first.bitcoin.contributedUsd)} (the same for stocks and bitcoin on one path).</p>
    </div>
  );
}
