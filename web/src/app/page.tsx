/**
 * Home page, top to bottom: the pitch, the BTC price and what $1 is in sats,
 * the Bitcoin Standard calculator (/standard), everyday consumer prices in
 * sats, a dollars -> sats converter, and links to the lecture and the NECTA
 * Map demo.
 *
 * The heading and links are static (prerendered at build time). Each part
 * that reads the database is its own async component inside <Suspense>: the
 * page shell loads instantly and the sections stream in, and each one
 * degrades on its own when the database can't be reached.
 */
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { EverydayPrices } from "@/components/EverydayPrices";
import { SatsConverter } from "@/components/SatsConverter";
import type { BtcPrices } from "@/lib/convert";
import { formatSats, formatUsd, SATS_PER_BTC } from "@/lib/format";
import type { SearchParams } from "@/lib/locationServer";
import { getConverterPrices, getLatestBtcUsd } from "@/lib/queries";

export default function Home({ searchParams }: { searchParams: SearchParams }) {
  return (
    <div className="flex flex-col gap-10">
      <section className="flex flex-col items-start gap-5 pt-4">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-5xl">
          Pricing life on a <span className="text-btc">bitcoin standard</span>.
        </h1>
        <p className="max-w-2xl text-muted">
          On a bitcoin standard, the question isn&apos;t &quot;how many dollars does it cost?&quot; but &quot;how many sats?&quot;.
          See what rent, groceries and fuel cost in bitcoin, and what your own net worth would be if every paycheck had gone into it.
        </p>
        <Suspense fallback={<p className="text-sm text-muted">Loading the BTC price…</p>}>
          <BtcLine />
        </Suspense>
      </section>

      <StandardTeaser />

      <section className="flex flex-col gap-4">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight">
            Everyday prices in <span className="text-btc">sats</span>
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-muted">
            What life in the U.S. costs on a bitcoin standard, since a month you choose (July 2015 by default): monthly prices converted at that month&apos;s
            average BTC price, next to the same prices in dollars. Sats prices fall when bitcoin&apos;s purchasing power
            rises.{" "}
            <Link href="/goods" className="text-white underline decoration-line underline-offset-4 hover:text-btc">
              About the data
            </Link>
          </p>
        </div>
        <Suspense fallback={<div className="h-64 animate-pulse rounded-xl bg-card" />}>
          <EverydayPrices variant="home" searchParams={searchParams} />
        </Suspense>
      </section>

      <Suspense fallback={null}>
        <Converter />
      </Suspense>

      <section className="grid gap-3 sm:grid-cols-2">
        <Link href="/goods/lecture" className="rounded-xl border border-line bg-card p-5 transition hover:border-btc">
          <p className="text-xs font-medium tracking-wide text-btc uppercase">Lecture</p>
          <h2 className="mt-1 text-lg font-semibold tracking-tight">Living on a bitcoin standard</h2>
          <p className="mt-1 text-sm text-muted">Then vs. today, item by item, in dollars and in sats. Or open the slide deck in lecture mode.</p>
        </Link>
        <Link href="/standard/flows" className="rounded-xl border border-line bg-card p-5 transition hover:border-btc">
          <p className="text-xs font-medium tracking-wide text-btc uppercase">NECTA Map</p>
          <h2 className="mt-1 text-lg font-semibold tracking-tight">Look up any bitcoin address</h2>
          <p className="mt-1 text-sm text-muted">Balance over time and every transaction, watch-only. Your browser asks mempool.space directly; nothing is stored.</p>
        </Link>
      </section>
    </div>
  );
}

/** Big link card to the Bitcoin Standard calculator. Static: no data needed. */
function StandardTeaser() {
  return (
    <Link
      href="/standard"
      className="flex flex-col gap-4 rounded-xl border border-btc/50 bg-linear-to-br from-btc/15 via-card to-card p-5 transition hover:border-btc sm:flex-row sm:items-center sm:justify-between sm:p-6"
    >
      <div>
        <p className="text-xs font-medium tracking-wide text-btc uppercase">Bitcoin Standard calculator</p>
        <h2 className="mt-1 text-xl font-semibold tracking-tight sm:text-2xl">
          Considering switching to a Bitcoin Standard?
        </h2>
        <p className="mt-1 max-w-xl text-sm text-muted">
          Find out what your net worth would be if you converted all of your income into Bitcoin.
        </p>
      </div>
      <span className="shrink-0 self-start rounded-lg bg-btc px-4 py-2.5 text-sm font-semibold text-black sm:self-center">
        Run the numbers →
      </span>
    </Link>
  );
}

/** The latest BTC price and what $1 buys in sats. Renders nothing without data: the rest of the page still works. */
async function BtcLine() {
  await connection(); // tell Next.js: render this per request, not at build time

  let btc: Awaited<ReturnType<typeof getLatestBtcUsd>>;
  try {
    btc = await getLatestBtcUsd();
  } catch {
    return <p className="text-sm text-muted">Live BTC price unavailable right now.</p>;
  }
  if (!btc) return null;
  return (
    <p className="flex flex-wrap items-baseline gap-x-6 gap-y-1 text-sm text-muted">
      <span>
        BTC/USD <span className="font-mono text-white">{formatUsd(btc.usd)}</span>
      </span>
      <span>
        $1 = <span className="font-mono text-btc">{formatSats(SATS_PER_BTC / btc.usd)}</span>
      </span>
    </p>
  );
}

/**
 * Loads BTC prices (latest + 1/2/5 years ago) and hands them to the
 * interactive converter card. Renders nothing if there's no data or the
 * query fails: the converter is a nice extra, not worth an error message.
 */
async function Converter() {
  await connection();

  let prices: BtcPrices | null;
  try {
    prices = await getConverterPrices();
  } catch {
    return null;
  }
  return prices ? <SatsConverter prices={prices} /> : null;
}
