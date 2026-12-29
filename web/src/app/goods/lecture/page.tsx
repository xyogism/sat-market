/**
 * /goods/lecture: the everyday-price highlights one per screen, in big type,
 * for a projector (scroll or press Page Down / Space to go to the next one).
 * Static route, so it wins over /goods/[slug]. Uses the chosen location
 * (cookie or ?loc=) like /goods: local items say where, estimates say so.
 * "Then" is the chosen start month (?from=YYYY-MM or the cookie; default July
 * 2015): the title, every slide and the numbers follow it.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { EmptyState } from "@/components/EmptyState";
import { localHighlights } from "@/components/EverydayPrices";
import { formatGoodsUsd, formatMonth, formatSatsOrBtc } from "@/lib/goods";
import { StartDatePicker } from "@/components/StartDatePicker";
import { fromBounds, fromDate, fromLabel, pageQuery } from "@/lib/startDate";
import { formatPct } from "@/lib/format";
import { type LocalizedGoods, localizeItems } from "@/lib/location";
import { getLocalData, requestFrom, requestLocation, type SearchParams } from "@/lib/locationServer";
import { getGoodsLatest } from "@/lib/queries";

export async function generateMetadata({ searchParams }: { searchParams: SearchParams }): Promise<Metadata> {
  return { title: `Living on a bitcoin standard: ${fromLabel(await requestFrom(searchParams))} vs today` };
}

export default function LecturePage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-card" />}>
      <Slides searchParams={searchParams} />
    </Suspense>
  );
}

async function Slides({ searchParams }: { searchParams: SearchParams }) {
  await connection();
  const loc = await requestLocation(searchParams);
  const from = await requestFrom(searchParams);
  let items: LocalizedGoods[];
  try {
    items = await getGoodsLatest(undefined, fromDate(from));
    if (loc) items = localizeItems(items, loc, await getLocalData(loc), fromDate(from));
  } catch {
    return <EmptyState title="Database not reachable">Everyday prices are unavailable right now.</EmptyState>;
  }
  const bySlug = new Map(items.map((i) => [i.slug, i]));
  const slides = localHighlights(
    items.filter((i) => i.sats !== null),
    loc,
    from,
  ).map((h) => ({ item: bySlug.get(h.slug)!, h }));
  const q = pageQuery({ loc: loc?.id, from });

  return (
    <div className="flex h-[calc(100vh-8rem)] snap-y snap-mandatory flex-col overflow-y-auto">
      <section className="flex min-h-full snap-start flex-col justify-center gap-4">
        <p className="text-sm tracking-wide text-muted uppercase">Living on a bitcoin standard</p>
        <h1 className="text-4xl font-semibold sm:text-6xl">
          What things cost in <span className="text-btc">sats</span>, {fromLabel(from)} vs today
        </h1>
        <p className="max-w-2xl text-lg text-muted">
          Same goods, two measuring sticks. In dollars, prices rise. In bitcoin, they mostly fall, because each sat
          buys more as bitcoin&apos;s purchasing power rises. Scroll for {slides.length} examples.
        </p>
        <StartDatePicker current={from} bounds={fromBounds(new Date())} label="Compare today with" className="self-start" />
        <p className="text-sm text-muted">
          {loc ? `Local prices for ${loc.name} where available (BLS regional prices; BEA estimates marked "est.").` : "U.S. averages."}
        </p>
      </section>
      {slides.map(({ item, h }) => (
        <section key={item.slug} className="flex min-h-full snap-start flex-col justify-center gap-6">
          <h2 className="text-3xl font-semibold sm:text-5xl">{h.subject}</h2>
          <div className="grid gap-6 sm:grid-cols-2">
            <div className="rounded-xl border border-line bg-card p-6">
              <p className="text-sm text-muted">In bitcoin</p>
              <p className="mt-2 font-mono text-3xl text-btc sm:text-5xl">
                {formatSatsOrBtc(item.firstSats!)} → {formatSatsOrBtc(item.sats!)}
              </p>
              <p className="mt-2 font-mono text-xl">{formatPct(h.changeSats)}</p>
            </div>
            <div className="rounded-xl border border-line bg-card p-6">
              <p className="text-sm text-muted">In dollars</p>
              <p className="mt-2 font-mono text-3xl sm:text-5xl">
                {formatGoodsUsd(item.firstUsd!)} → {formatGoodsUsd(item.usd!)}
              </p>
              <p className="mt-2 font-mono text-xl">{formatPct(h.changeUsd)}</p>
            </div>
          </div>
          <p className="text-muted">
            {formatMonth(item.firstMonth!)} → {formatMonth(item.month!)}
            {h.note ? <span className="text-amber-300/80"> ({h.note})</span> : null} · {item.source}
            {item.local && item.local.kind !== "national" ? ` · ${item.local.label}` : ""} ·{" "}
            <Link href={`/goods/${item.slug}${q}`} className="text-white underline decoration-line underline-offset-4 hover:text-btc">
              chart and sources
            </Link>
          </p>
        </section>
      ))}
    </div>
  );
}
