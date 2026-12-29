/**
 * /goods: every everyday item, plus how the numbers are made.
 */
import type { Metadata } from "next";
import { Suspense } from "react";
import { EverydayPrices } from "@/components/EverydayPrices";
import type { SearchParams } from "@/lib/locationServer";
import { GOODS_FIRST_MONTH } from "@/lib/goods";
import { fromLabel } from "@/lib/startDate";

export const metadata: Metadata = { title: "Everyday prices in sats" };

export default function GoodsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-3 pt-4">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
          Everyday prices in <span className="text-btc">sats</span>
        </h1>
        <p className="max-w-2xl text-muted">
          What rent, groceries, college, a home, fuel and subscriptions cost in the U.S. since a month you pick
          (July 2015 by default), measured in bitcoin and in dollars side by side. Sats prices fall when bitcoin&apos;s purchasing power rises: green means
          cheaper (for wages, income and assets, green means worth more).
        </p>
      </section>

      <Suspense fallback={<div className="h-64 animate-pulse rounded-xl bg-card" />}>
        <EverydayPrices searchParams={searchParams} />
      </Suspense>

      <section className="rounded-xl border border-line bg-card p-4 text-sm sm:p-6">
        <h2 className="text-lg font-semibold">How the numbers are made</h2>
        <ul className="mt-3 flex list-disc flex-col gap-2 pl-5 text-muted">
          <li>
            <span className="text-white">Sats</span> = USD price ÷ the average of BTC&apos;s daily closes (UTC) in the
            same month × 100,000,000. Consumer prices are monthly averages, so we compare them with a monthly average
            BTC price rather than one day&apos;s close. The data goes back to {fromLabel(GOODS_FIRST_MONTH.slice(0, 7))},
            the first month of BTC daily prices (the same data as the Bitcoin Standard calculator); pick a later
            start month in the picker, or with <code>?from=YYYY-MM</code> in a link, and every &quot;then vs now&quot;
            is measured from it (an item whose data starts later uses its own first month and says so).
          </li>
          <li>
            <span className="text-white">Prices</span> (eggs, milk, gasoline, electricity...) are U.S. city averages
            from the Bureau of Labor Statistics, published about two weeks after the month ends. October 2025 is
            missing: BLS collected no data during the government shutdown.
          </li>
          <li>
            <span className="text-white">CPI-adjusted items</span> (rent, tuition, cars, health...) have no average
            dollar price, only a price index. We anchor the index to a dollar amount in one month (a cited real price
            where there is one: Census median rent, College Board tuition, Kelley Blue Book new car; otherwise $100 or
            $1,000) and move it with the index.
          </li>
          <li>
            <span className="text-white">FRED</span> (St. Louis Fed): median new-home price (quarterly), the Freddie
            Mac 30-year mortgage rate, median household income (yearly), the federal minimum wage and the S&amp;P 500.
            Quarterly and yearly figures are used for every month of their period.
          </li>
          <li>
            <span className="text-white">Big Mac</span>: The Economist&apos;s Big Mac index (January and July surveys).{" "}
            <span className="text-white">Gold</span>: World Bank Pink Sheet. <span className="text-white">Live cattle</span>:
            USDA&apos;s weekly 5-area fed steer price, averaged per month.
          </li>
          <li>
            <span className="text-white">Subscriptions</span> are U.S. list prices for new subscribers, researched by
            hand. Every price change links to its source on the item&apos;s page. YouTube Premium (Oct 2015), Amazon
            Prime monthly (Apr 2016) and Disney+ (Nov 2019) start when they launched.
          </li>
          <li>
            <span className="text-white">Your location</span>: groceries, gasoline and electricity use BLS average
            prices for the 4 Census regions (and ~20 metro areas for gasoline and electricity), measured monthly since
            2015. Rent, goods and services are estimates: the U.S. price × the{" "}
            <a href="https://www.bea.gov/data/prices-inflation/regional-price-parities-state-and-metro-area" className="underline decoration-line underline-offset-4 hover:text-btc">
              BEA regional price parity
            </a>{" "}
            of the state or metro area for that category and year (2015-2024; 2024 for later months). Subscriptions, the
            median home, wages, income and assets are national. The location is kept in this browser only; a link with <code>?loc=</code> shares it.
          </li>
          <li>
            <span className="text-white">A month of living</span> and the <span className="text-white">grocery bag</span>{" "}
            are sums of the items above, with the quantities listed on their pages.
          </li>
        </ul>
      </section>
    </div>
  );
}
