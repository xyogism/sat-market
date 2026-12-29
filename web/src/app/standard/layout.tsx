/**
 * The Bitcoin Standard area: "What would my net worth be if I had converted
 * all my income into bitcoin since <date>?", in several views (tabs, each its
 * own URL, StandardTabs.tsx):
 *
 *   /standard               History: real prices, from the switch date to today.
 *   /standard/projections   Projections: the projection lab, the assumed price
 *                           path, scenarios, stress tests, the years ahead.
 *   /standard/analysis      Sensitivity: heatmap, tipping points,
 *                           entry points, savings goal solver.
 *   /standard/flows         NECTA Map demo: paste an address, see its balance
 *                           over time and transactions (watch-only, stateless,
 *                           components/necta/NectaDemo.tsx).
 *
 * The heading and tabs are static. The calculator views need BTC's full daily
 * history, so it loads here, once, inside <Suspense>: the server reads the
 * closes and hands them to StandardProvider (client), which holds the inputs
 * shared by the views (so they survive moving between tabs) and does all the
 * math in the browser (lib/standard/). Everything the visitor types stays in
 * the browser. StandardViews renders the view for the URL; the pages only
 * carry each URL's metadata.
 *
 * The "Start from a typical American" income presets use yearly BLS data: the
 * committed snapshot, with whatever newer values the worker stored in
 * `bls_annual` merged over it (lib/standard/income/).
 */
import { connection } from "next/server";
import { Suspense } from "react";
import { EmptyState } from "@/components/EmptyState";
import { NectaDemo } from "@/components/necta/NectaDemo";
import { StandardProvider } from "@/components/StandardProvider";
import { StandardTabs } from "@/components/StandardTabs";
import { StandardSwitch, StandardViews } from "@/components/StandardViews";
import { getBlsAnnual, getBtcDailyCloses, getSp500Monthly } from "@/lib/queries";
import { INCOME_SNAPSHOT, mergeSeries, type SeriesMap } from "@/lib/standard/income/presets";
import type { DailyClose } from "@/lib/standard/types";

export default function StandardLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3 pt-4">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
          Considering switching to a <span className="text-btc">Bitcoin Standard</span>?
        </h1>
        <p className="max-w-2xl text-muted">
          Find out what your net worth would be if you converted all of your income into Bitcoin.
        </p>
      </section>

      <div className="flex flex-col gap-5">
        <StandardTabs />
        <StandardSwitch
          necta={<NectaDemo />}
          calculator={
            <Suspense fallback={<div className="h-[40rem] animate-pulse rounded-xl bg-card" />}>
              <StandardData />
            </Suspense>
          }
        />
        {children}
      </div>
    </div>
  );
}

/** Loads every BTC daily close (at request time) and the income series, then the views. */
async function StandardData() {
  await connection(); // render per request, not at build time

  let closes: DailyClose[];
  let incomeSeries: SeriesMap;
  let sp500: [number, number][] = [];
  try {
    const [rows, blsRows, sp] = await Promise.all([getBtcDailyCloses(), getBlsAnnual(), getSp500Monthly().catch(() => [])]);
    closes = rows;
    sp500 = sp;
    incomeSeries = mergeSeries(INCOME_SNAPSHOT, blsRows);
  } catch {
    return (
      <EmptyState title="Database not reachable">
        Check that Postgres is running and <code className="text-btc">DATABASE_URL</code> is set.
      </EmptyState>
    );
  }

  // The switch date must be at least a month before the newest close, so we need a bit of history.
  if (closes.length < 60) {
    return (
      <EmptyState title="Not enough BTC history yet">
        Run <code className="text-btc">npm run backfill -- btc --timeframe 1d</code> in <code>/worker</code>.
      </EmptyState>
    );
  }
  return (
    <StandardProvider closes={closes} incomeSeries={incomeSeries} sp500={sp500}>
      <StandardViews />
    </StandardProvider>
  );
}
