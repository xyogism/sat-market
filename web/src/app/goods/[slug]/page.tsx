/**
 * Everyday item page, e.g. /goods/eggs: the latest price in sats and USD,
 * how it changed, a monthly chart, and where the numbers come from.
 *
 * `params` is only known at request time, so the part
 * of the page that uses it sits inside <Suspense>.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { Change } from "@/components/Change";
import { EmptyState } from "@/components/EmptyState";
import { invertFor } from "@/components/EverydayPrices";
import { PriceChart } from "@/components/PriceChart";
import { formatBtc, formatDate, formatSats, formatUsd } from "@/lib/format";
import {
  CHANGE_PERIODS,
  FEDERAL_MIN_WAGE,
  formatGoodsUsd,
  formatMonth,
  formatSatsOrBtc,
  GOODS_RANGES,
  type GoodsLatest,
  itemQuantity,
  minimumWageHours,
  missingMonths,
  normalizeSlug,
  type PriceChange,
  sinceLabel,
  startsLate,
} from "@/lib/goods";
import { areaSeriesId, BEA_RPP_URL, type LocalizedGoods, localHistory, localizeItems, type LocationDef, locationGroups, US } from "@/lib/location";
import { getLocalData, requestFrom, requestLocation, type SearchParams } from "@/lib/locationServer";
import { getGoodsHistory, getGoodsItem, getPriceChanges } from "@/lib/queries";
import { LocationPicker } from "@/components/LocationPicker";
import { StartDatePicker } from "@/components/StartDatePicker";
import { DEFAULT_FROM, fromBounds, fromDate, fromLabel, fromShort } from "@/lib/startDate";

import { goodsItemMeta } from "@/lib/seo";

export async function generateMetadata({ params }: PageProps<"/goods/[slug]">): Promise<Metadata> {
  const slug = normalizeSlug((await params).slug);
  try {
    const item = slug ? await getGoodsItem(slug) : null;
    return goodsItemMeta(slug ?? "", item);
  } catch {
    return { title: "Everyday prices in sats" };
  }
}

export default function GoodsItemPage({ params, searchParams }: PageProps<"/goods/[slug]">) {
  return (
    <div className="flex flex-col gap-6">
      <Link href="/goods" className="text-sm text-muted hover:text-white">
        ← Everyday prices
      </Link>
      <Suspense fallback={<div className="h-40 animate-pulse rounded-xl bg-card" />}>
        <ItemContent params={params} searchParams={searchParams as SearchParams} />
      </Suspense>
    </div>
  );
}

async function ItemContent({ params, searchParams }: { params: PageProps<"/goods/[slug]">["params"]; searchParams: SearchParams }) {
  await connection(); // today's date sets the picker's range: per request, not at build time
  const slug = normalizeSlug((await params).slug);
  if (!slug) notFound();
  const loc = await requestLocation(searchParams);
  const from = await requestFrom(searchParams);
  const fromD = fromDate(from);

  let item: LocalizedGoods | null;
  let changes: PriceChange[];
  let months: string[];
  try {
    let history;
    [item, changes, history] = await Promise.all([getGoodsItem(slug, fromD), getPriceChanges(slug), getGoodsHistory(slug, "all")]);
    if (item && loc) {
      const data = await getLocalData(loc, [slug]);
      item = localizeItems([item], loc, data, fromD)[0];
      history = localHistory(slug, loc, data, "all");
    }
    months = history.map((p) => new Date(p.time * 1000).toISOString().slice(0, 10));
  } catch {
    return (
      <EmptyState title="Database not reachable">
        Check that Postgres is running and <code className="text-btc">DATABASE_URL</code> is set.
      </EmptyState>
    );
  }
  if (!item) notFound();

  if (item.sats === null) {
    return (
      <div className="flex flex-col gap-6">
        <h1 className="text-2xl font-semibold">{item.name}</h1>
        <EmptyState title="No data yet">
          Run <code className="text-btc">npm run backfill -- goods</code> in <code>/worker</code> (or wait for the
          worker&apos;s next sync).
        </EmptyState>
      </div>
    );
  }

  const month = formatMonth(item.month!);
  const invert = invertFor(item);
  const gaps = missingMonths(months);
  const hours = (usd: number) => {
    const h = minimumWageHours(usd);
    return h < 1 ? `${Math.round(h * 60)} minutes` : `${h.toLocaleString("en-US", { maximumFractionDigits: h < 10 ? 1 : 0 })} hours`;
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <LocationPicker current={loc?.id ?? US} groups={locationGroups()} />
        <StartDatePicker current={from} bounds={fromBounds(new Date())} label="Compare today with" />
      </div>
      <div>
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h1 className="text-2xl font-semibold">{item.name}</h1>
          <span className="text-muted">{itemQuantity(item)}</span>
        </div>

        <p className="mt-3 font-mono text-4xl font-semibold text-btc sm:text-6xl">{formatSats(item.sats)}</p>
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 font-mono text-sm">
          {item.sats >= 1_000_000 && <span className="text-muted">{formatBtc(item.sats)}</span>}
          <span>
            {formatGoodsUsd(item.usd!)} <span className="text-muted">in {month}</span>
          </span>
          <span className="text-muted">BTC avg {formatUsd(item.btcUsd!)}</span>
        </div>
        <p className="mt-3 max-w-2xl text-sm text-muted">{item.description}</p>
      </div>

      {loc && <LocalVsNational item={item} loc={loc} />}

      {/* Changes over 1, 5, 10 years and since the start, in sats and in dollars side by side. */}
      <section className="flex flex-col gap-2">
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {CHANGE_PERIODS.map((p) => (
            <div key={p.id} className="rounded-xl border border-line bg-card px-4 py-3">
              <dt className="text-xs text-muted">
                {p.id === "start" ? sinceLabel(item.firstMonth!.slice(0, 7)) : `Change over ${p.label.replace("Y", " years").replace("1 years", "1 year")}`}
              </dt>
              <dd className="mt-1 font-mono">
                <Change value={item[p.sats]} invert={invert} /> <span className="text-xs text-muted">sats</span>
              </dd>
              <dd className="font-mono text-sm">
                <Change value={item[p.usd]} invert={invert} /> <span className="text-xs text-muted">USD</span>
              </dd>
            </div>
          ))}
        </dl>
        {item.firstMonth && item.firstSats !== null && item.firstUsd !== null && (
          <p className="text-sm text-muted">
            {formatMonth(item.firstMonth)}: <span className="font-mono text-btc">{formatSatsOrBtc(item.firstSats)}</span>{" "}
            (<span className="font-mono">{formatGoodsUsd(item.firstUsd)}</span>) → {month}:{" "}
            <span className="font-mono text-btc">{formatSatsOrBtc(item.sats)}</span> (
            <span className="font-mono">{formatGoodsUsd(item.usd!)}</span>). Sats prices fall when bitcoin&apos;s
            purchasing power rises.
            {invert && item.slug !== "min-wage-hour" && (
              <>
                {" "}
                In work time: {hours(item.firstUsd)} then, {hours(item.usd!)} now, at the federal minimum wage (
                {formatUsd(FEDERAL_MIN_WAGE)}/hour).
              </>
            )}
          </p>
        )}
      </section>

      {(item.historyNote || startsLate(item, from) || gaps.length > 0) && (
        <section className="rounded-xl border border-line bg-card p-4 text-sm">
          <h2 className="font-semibold">About this history</h2>
          {startsLate(item, from) && (
            <p className="mt-1 text-muted">
              Starts in {formatMonth(item.firstMonth!)}, not {fromLabel(from)}: &quot;since&quot; changes are measured from
              its own first month.
            </p>
          )}
          {item.historyNote && <p className="mt-1 text-muted">{item.historyNote}</p>}
          {gaps.length > 0 && (
            <p className="mt-1 text-muted">
              Missing months:{" "}
              {gaps.map(([a, b]) => (a === b ? formatMonth(a) : `${formatMonth(a)} - ${formatMonth(b)}`)).join(", ")}.
            </p>
          )}
        </section>
      )}

      <PriceChart
        key={`${from}|${loc?.id ?? ""}`}
        historyUrl={`/api/goods/${item.slug}?from=${from}${loc ? `&loc=${loc.id}` : ""}`}
        ranges={from === DEFAULT_FROM ? GOODS_RANGES.filter((r) => r !== "from") : GOODS_RANGES}
        rangeLabels={{ from: `Since ${fromShort(from)}`, all: "Full history" }}
        defaultRange={from === DEFAULT_FROM ? "all" : "from"}
        defaultUnit="both"
        monthly
        invertChange={invert}
        bothOption
        logOption
      />

      <Sources item={item} changes={changes} />
    </div>
  );
}

/** The local price next to the U.S. average, and how the local one was made. */
function LocalVsNational({ item, loc }: { item: LocalizedGoods; loc: LocationDef }) {
  const link = "text-white underline decoration-line underline-offset-4 hover:text-btc";
  const info = item.local;
  const nat = item.national;
  if (!info || !nat) return null;
  const isLocal = info.kind !== "national";
  const vsUs = isLocal && nat.usd ? item.usd! / nat.usd - 1 : null;
  return (
    <section className={`rounded-xl border bg-card p-4 text-sm ${info.estimate ? "border-amber-300/40" : "border-line"}`}>
      <h2 className="font-semibold">
        {isLocal ? `${loc.name} vs the U.S. average` : `Same price in ${loc.name}`}
        {info.estimate && <span className="ml-2 rounded bg-amber-300/10 px-1.5 py-0.5 text-xs font-normal text-amber-300">estimate</span>}
      </h2>
      {isLocal && nat.sats != null && nat.usd != null && (
        <dl className="mt-2 grid grid-cols-2 gap-3 font-mono sm:grid-cols-3">
          <div>
            <dt className="font-sans text-xs text-muted">{loc.name}</dt>
            <dd className="text-btc">{formatSatsOrBtc(item.sats!)}</dd>
            <dd>{formatGoodsUsd(item.usd!)}</dd>
          </div>
          <div>
            <dt className="font-sans text-xs text-muted">U.S. average{nat.month && nat.month !== item.month ? ` (${formatMonth(nat.month)})` : ""}</dt>
            <dd className="text-btc">{formatSatsOrBtc(nat.sats)}</dd>
            <dd>{formatGoodsUsd(nat.usd)}</dd>
          </div>
          {vsUs !== null && (
            <div>
              <dt className="font-sans text-xs text-muted">Local vs U.S.</dt>
              <dd>
                {vsUs >= 0 ? "+" : ""}
                {(vsUs * 100).toFixed(1)}%
              </dd>
            </div>
          )}
        </dl>
      )}
      <p className="mt-2 text-muted">
        {info.note}{" "}
        {info.kind === "area" && info.area && item.seriesId && (
          <a href={`https://data.bls.gov/timeseries/${areaSeriesId(item.seriesId, info.area)}`} className={`font-mono ${link}`} target="_blank" rel="noopener noreferrer">
            {areaSeriesId(item.seriesId, info.area)}
          </a>
        )}
        {info.kind === "rpp" && (
          <a href={BEA_RPP_URL} className={link} target="_blank" rel="noopener noreferrer">
            BEA regional price parities
          </a>
        )}
      </p>
      {isLocal && (
        <p className="mt-1 text-xs text-muted">The changes and the chart on this page use the local prices.</p>
      )}
    </section>
  );
}

/** Where every number on the page comes from. */
function Sources({ item, changes }: { item: GoodsLatest; changes: PriceChange[] }) {
  const link = "text-white underline decoration-line underline-offset-4 hover:text-btc";
  return (
    <section className="rounded-xl border border-line bg-card p-4 text-sm sm:p-6">
      <h2 className="text-lg font-semibold">Source</h2>

      {item.kind !== "curated" && (
        <p className="mt-2 text-muted">
          {item.source}
          {!item.seriesId && item.sourceUrl && (
            <>
              {" "}
              (
              <a href={item.sourceUrl} className={link} target="_blank" rel="noopener noreferrer">
                source
              </a>
              )
            </>
          )}
          {item.seriesId && (
            <>
              , series{" "}
              {item.sourceUrl ? (
                <a href={item.sourceUrl} className={`font-mono ${link}`} target="_blank" rel="noopener noreferrer">
                  {item.seriesId}
                </a>
              ) : (
                <span className="font-mono text-white">{item.seriesId}</span>
              )}
            </>
          )}
          .{" "}
          {item.kind === "index"
            ? "Monthly index, not seasonally adjusted."
            : item.frequency === "quarterly"
              ? "Quarterly; each quarter's value is used for its three months."
              : item.frequency === "annual"
                ? "Yearly; each year's value is used for its twelve months."
                : item.frequency === "semiannual"
                  ? "Surveyed every January and July; each survey's price is used until the next."
                  : "Monthly."}
        </p>
      )}

      {item.kind === "index" && item.baseUsd !== null && item.baseMonth && (
        <p className="mt-2 text-muted">
          Dollar value = {formatUsd(item.baseUsd)} × index ÷ index in {formatMonth(item.baseMonth)}.
          {item.baseSourceUrl && (
            <>
              {" "}
              <a href={item.baseSourceUrl} className={link} target="_blank" rel="noopener noreferrer">
                Source of the starting amount
              </a>
              . CPI indexes adjust for quality changes, so this can rise more slowly than sticker prices.
            </>
          )}
        </p>
      )}

      {changes.length > 0 && (
        <>
          <p className="mt-2 text-muted">
            U.S. list prices for new subscribers, researched by hand. Each month uses the price in effect on its last
            day.
          </p>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left">
              <thead className="text-xs text-muted">
                <tr className="border-b border-line">
                  <th className="py-2 pr-4 font-normal">Since</th>
                  <th className="py-2 pr-4 font-normal">Price</th>
                  <th className="py-2 font-normal">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {changes.map((c, i) => (
                  <tr key={c.effectiveDate} className="align-top">
                    {/* The first entry is the price already in effect when our data starts. */}
                    <td className="py-2 pr-4 whitespace-nowrap">
                      {i === 0 ? `${formatMonth(c.effectiveDate)} or earlier` : formatDate(c.effectiveDate)}
                    </td>
                    <td className="py-2 pr-4 font-mono">{formatUsd(c.priceUsd)}</td>
                    <td className="py-2">
                      <a href={c.sourceUrl} className={link} target="_blank" rel="noopener noreferrer">
                        {c.sourceName}
                      </a>
                      {c.note && <div className="text-xs text-muted">{c.note}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <p className="mt-3 text-xs text-muted">
        Sats use the average of BTC&apos;s daily closes (Coinbase, UTC) in each month; for the current month, the
        average so far.
      </p>
    </section>
  );
}
