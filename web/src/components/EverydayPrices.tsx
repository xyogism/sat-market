/**
 * "Everyday prices in sats". Two variants:
 *   - "home": the headline card (a month of living), the top highlights and a
 *     link to /goods.
 *   - "full" (/goods): the headline card, every highlight, and one table per
 *     category with each item's price and its change in sats AND in dollars
 *     over 1, 5 and 10 years and since the chosen start month (default July
 *     2015, `?from=YYYY-MM`, see lib/startDate.ts), side by side like the
 *     stocks table.
 *
 * A server component that reads the database itself, so pages render it
 * inside <Suspense> (it streams in after the page shell).
 *
 * Location (lib/location.ts): with a state or metro chosen (picker, cookie or
 * ?loc=), every price is the LOCAL one and the U.S. average is shown under it.
 *
 * Start month: every "then vs now" (highlights, "since" column, headline card)
 * is measured from the chosen month; items whose data starts later use their
 * own first month and say "starts <Month Year>".
 */
import Link from "next/link";
import { connection } from "next/server";
import { Change } from "./Change";
import { EmptyState } from "./EmptyState";
import {
  CATEGORIES,
  CHANGE_PERIODS,
  formatGoodsUsd,
  formatMonth,
  formatSatsOrBtc,
  type GoodsLatest,
  highlight,
  HIGHLIGHT_SLUGS,
  type Highlight,
  itemQuantity,
  sinceLabel,
  startsNote,
} from "@/lib/goods";
import { type LocalizedGoods, localizeItems, locationGroups, type LocationDef, US } from "@/lib/location";
import { getLocalData, requestFrom, requestLocation, type SearchParams } from "@/lib/locationServer";
import { getGoodsLatest } from "@/lib/queries";
import { type FromBounds, fromBounds, fromDate, fromLabel, pageQuery } from "@/lib/startDate";
import { LocationPicker } from "./LocationPicker";
import { StartDatePicker } from "./StartDatePicker";

/** Things you pay for: cheaper = green. Benchmarks (income, wages, assets) are things you earn or own: more = green. */
export const invertFor = (item: Pick<GoodsLatest, "category">) => item.category !== "benchmarks";

export async function EverydayPrices({ variant = "full", searchParams }: { variant?: "home" | "full"; searchParams?: SearchParams }) {
  await connection(); // render per request, not at build time
  const loc = await requestLocation(searchParams);
  const from = await requestFrom(searchParams);
  const bounds = fromBounds(new Date());

  let items: LocalizedGoods[];
  try {
    items = await getGoodsLatest(undefined, fromDate(from));
    if (loc) items = localizeItems(items, loc, await getLocalData(loc), fromDate(from));
  } catch {
    return (
      <EmptyState title="Everyday prices unavailable">
        The price database isn&apos;t reachable right now. Please try again in a moment.
      </EmptyState>
    );
  }

  const withData = items.filter((i) => i.sats !== null);
  if (withData.length === 0) {
    return (
      <EmptyState title="No everyday prices yet">
        Run <code className="text-btc">npm run backfill -- goods</code> in <code>/worker</code> (or restart the
        worker container).
      </EmptyState>
    );
  }

  const headline = withData.find((i) => i.slug === "household-basket") ?? withData.find((i) => i.category === "overall");
  const highlights = localHighlights(withData, loc, from);
  const q = pageQuery({ loc: loc?.id, from });

  if (variant === "home") {
    return (
      <div className="flex flex-col gap-4">
        {loc && (
          <p className="text-sm text-muted">
            Local prices for <span className="text-white">{loc.name}</span> where we have them ·{" "}
            <Link href={`/goods${pageQuery({ from })}`} className="underline decoration-line underline-offset-4 hover:text-btc">
              change
            </Link>
          </p>
        )}
        <StartDatePicker current={from} bounds={bounds} label="Compare today with" />
        {headline && <HeadlineCard item={headline} q={q} from={from} />}
        <Highlights highlights={highlights.slice(0, 4)} q={q} />
        <Link href={`/goods${q}`} className="text-sm text-white underline decoration-line underline-offset-4 hover:text-btc">
          All {withData.length} everyday prices, in sats and dollars →
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <LocationBar loc={loc} from={from} bounds={bounds} />
      {headline && <HeadlineCard item={headline} q={q} from={from} />}
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-semibold">Highlights: {fromLabel(from)} vs today</h2>
          <Link href={`/goods/lecture${q}`} className="text-sm text-white underline decoration-line underline-offset-4 hover:text-btc">
            Lecture mode (full screen) →
          </Link>
        </div>
        <Highlights highlights={highlights} q={q} />
      </section>

      <section className="flex flex-col gap-4">
        <div>
          <h2 className="text-lg font-semibold">Every item, sats vs dollars</h2>
          <p className="mt-1 max-w-3xl text-sm text-muted">
            Each change compares the newest month with the same month 1, 5 and 10 years earlier, and with{" "}
            {fromLabel(from)} (the month you picked, or the item&apos;s first month if its data starts later: marked
            &quot;starts ...&quot;).
            Top: in sats. Below: in dollars. Sats prices <span className="text-white">fall</span> when bitcoin&apos;s
            purchasing power rises, so most items are far cheaper in sats even though they cost more dollars.
          </p>
        </div>
        {CATEGORIES.map(({ id, label }) => {
          const group = withData.filter((i) => i.category === id);
          if (group.length === 0) return null;
          return <GoodsTable key={id} label={label} items={group} q={q} from={from} />;
        })}
      </section>
    </div>
  );
}

/** One category: price in sats and USD, then each period's change in sats (top) and USD (below). */
function GoodsTable({ label, items, q, from }: { label: string; items: LocalizedGoods[]; q: string; from: string }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-card">
      <table className="w-full min-w-[640px] text-left text-sm">
        <thead className="text-xs text-muted">
          <tr className="border-b border-line">
            <th className="px-3 py-2 font-medium text-white">{label}</th>
            <th className="px-3 py-2 text-right font-normal">Sats</th>
            <th className="px-3 py-2 text-right font-normal">USD</th>
            {CHANGE_PERIODS.map((p) => (
              <th key={p.id} className={`px-3 py-2 text-right font-normal ${p.id === "5y" || p.id === "10y" ? "hidden md:table-cell" : ""}`}>
                {p.id === "start" ? sinceLabel(from) : p.label}
                <span className="block text-[10px]">sats / USD</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {items.map((item) => (
            <tr key={item.slug} className="align-top hover:bg-line/30">
              <td className="px-3 py-2">
                <Link href={`/goods/${item.slug}${q}`} className="font-medium hover:text-btc">
                  {item.name}
                </Link>
                <div className="text-xs text-muted">
                  {itemQuantity(item)} · {formatMonth(item.month!)}
                </div>
                {item.local && (
                  <div className={`text-[10px] ${item.local.estimate ? "text-amber-300/80" : "text-muted"}`} title={item.local.note}>
                    {item.local.label}
                  </div>
                )}
              </td>
              <td className="px-3 py-2 text-right font-mono whitespace-nowrap text-btc">
                {formatSatsOrBtc(item.sats!)}
                {item.local && item.local.kind !== "national" && item.national?.sats != null && (
                  <span className="block text-[10px] text-muted">U.S. {formatSatsOrBtc(item.national.sats)}</span>
                )}
              </td>
              <td className="px-3 py-2 text-right font-mono whitespace-nowrap">
                {formatGoodsUsd(item.usd!)}
                {item.local && item.local.kind !== "national" && item.national?.usd != null && (
                  <span className="block text-[10px] text-muted">U.S. {formatGoodsUsd(item.national.usd)}</span>
                )}
              </td>
              {CHANGE_PERIODS.map((p) => (
                <td
                  key={p.id}
                  className={`px-3 py-2 text-right font-mono text-xs whitespace-nowrap ${p.id === "5y" || p.id === "10y" ? "hidden md:table-cell" : ""}`}
                >
                  <Change value={item[p.sats]} invert={invertFor(item)} />
                  <span className="block opacity-80">
                    <Change value={item[p.usd]} invert={invertFor(item)} />
                  </span>
                  {p.id === "start" && startsNote(item, from) && (
                    <span className="block text-[10px] text-amber-300/80">{startsNote(item, from)}</span>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** "A median home cost ₿1,103 in Jul 2015 and ₿5.9 today", with the dollar comparison below. */
export function Highlights({ highlights, large = false, q = "" }: { highlights: Highlight[]; large?: boolean; q?: string }) {
  return (
    <ul className={`grid gap-3 ${large ? "" : "sm:grid-cols-2"}`}>
      {highlights.map((h) => (
        <li key={h.slug}>
          <Link
            href={`/goods/${h.slug}${q}`}
            className="flex h-full flex-col gap-1 rounded-xl border border-line bg-card px-4 py-3 transition hover:border-btc"
          >
            <span className="font-semibold">{h.subject}</span>
            <span className="text-sm text-btc">{h.sats}</span>
            <span className="text-sm text-muted">{h.usd}</span>
            {h.note && <span className="text-xs text-amber-300/80">{h.note}</span>}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** The headline card: a month of living in sats, then and now, with dollars beside it. */
function HeadlineCard({ item, q, from }: { item: LocalizedGoods; q: string; from: string }) {
  const h = highlight(item, from);
  return (
    <Link
      href={`/goods/${item.slug}${q}`}
      className="block rounded-xl border border-line bg-card p-4 transition hover:border-btc sm:p-6"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="max-w-2xl">
          <p className="text-sm text-muted">
            {item.name} · {formatMonth(item.month!)}
          </p>
          <p className="mt-1 font-mono text-3xl font-semibold text-btc">{formatSatsOrBtc(item.sats!)}</p>
          <p className="mt-1 text-sm">
            = <span className="font-mono">{formatGoodsUsd(item.usd!)}</span>. {item.description}
          </p>
          {item.local && item.local.kind !== "national" && item.national?.usd != null && item.national.sats != null && (
            <p className="mt-1 text-xs text-muted">
              Local{item.local.estimate ? " (partly estimated)" : ""}. U.S. average: {formatSatsOrBtc(item.national.sats)} ={" "}
              {formatGoodsUsd(item.national.usd)}.
            </p>
          )}
        </div>
        {h && (
          <dl className="grid shrink-0 grid-cols-2 gap-x-6 gap-y-1 text-sm">
            <dt className="text-muted">
              In {formatMonth(item.firstMonth!)}
              {h.note && <span className="block text-[10px] text-amber-300/80">{h.note}</span>}
            </dt>
            <dd className="text-right font-mono">{formatSatsOrBtc(item.firstSats!)}</dd>
            <dt className="text-muted">Since then, in sats</dt>
            <dd className="text-right font-mono">
              <Change value={h.changeSats} invert />
            </dd>
            <dt className="text-muted">In dollars</dt>
            <dd className="text-right font-mono">
              <Change value={h.changeUsd} invert /> <span className="text-xs text-muted">({formatGoodsUsd(item.firstUsd!)})</span>
            </dd>
          </dl>
        )}
      </div>
    </Link>
  );
}

/**
 * The highlights for a location: local items say where ("in California",
 * "est." for BEA estimates); national ones (median home, wages, assets) as usual.
 */
export function localHighlights(items: LocalizedGoods[], loc: LocationDef | null, from?: string): Highlight[] {
  return HIGHLIGHT_SLUGS.map((slug) => items.find((i) => i.slug === slug))
    .map((i) => {
      const h = i ? highlight(i, from) : null;
      if (!h || !loc || !i?.local || i.local.kind === "national") return h;
      const how = i.local.estimate ? " (est.)" : i.local.kind === "area" && i.local.area === loc.region ? ` (${i.local.label.replace(/^BLS /, "")} region price)` : "";
      return { ...h, subject: `${h.subject} in ${loc.name}${how}` };
    })
    .filter((h): h is Highlight => h !== null);
}

/** The picker, and what "local" means when a place is chosen. */
function LocationBar({ loc, from, bounds }: { loc: LocationDef | null; from: string; bounds: FromBounds }) {
  return (
    <section className="flex flex-col gap-2 rounded-xl border border-line bg-card px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <LocationPicker current={loc?.id ?? US} groups={locationGroups()} />
        <StartDatePicker current={from} bounds={bounds} label="Compare today with" />
      </div>
      {loc ? (
        <p className="max-w-3xl text-xs text-muted">
          Prices for <span className="text-white">{loc.name}</span>, with the U.S. average under each. Groceries, gas and
          electricity are real BLS average prices for {loc.blsArea ? "this metro area or " : ""}its Census region
          (BLS doesn&apos;t publish them by state). Rent, goods and services are{" "}
          <span className="text-amber-300/80">estimates</span>: the U.S. price × BEA&apos;s regional price parity for{" "}
          {loc.kind === "metro" ? "this metro area" : "this state"}, year by year. Subscriptions, the median home, wages
          and assets stay national. Each item&apos;s page says which method it uses.
        </p>
      ) : (
        <p className="max-w-3xl text-xs text-muted">
          U.S. averages. Pick a state or metro area to see local prices: BLS regional and metro prices where they exist,
          BEA regional price parities otherwise.
        </p>
      )}
    </section>
  );
}
