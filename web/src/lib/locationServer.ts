/**
 * Server side of the location setting: which location a request asks for,
 * and the database rows localization needs (lib/location.ts does the math).
 *
 * The location comes from, in order: the `?loc=` query parameter (shareable
 * links, e.g. /goods?loc=san-francisco), the `satmarket_location` cookie (set
 * by the picker, which also keeps it in localStorage), else the U.S. average.
 */
import "server-only";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { query } from "./db";
import { parseFrom, START_COOKIE } from "./startDate";
import { areaCodes, findLocation, type LocalData, LOCATION_COOKIE, type LocationDef, neededSlugs } from "./location";

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** The requested location (null: U.S. average). */
export async function requestLocation(searchParams?: SearchParams): Promise<LocationDef | null> {
  const params = searchParams ? await searchParams : {};
  const fromUrl = typeof params.loc === "string" ? params.loc : undefined;
  if (fromUrl !== undefined) return findLocation(fromUrl);
  const jar = await cookies();
  return findLocation(jar.get(LOCATION_COOKIE)?.value);
}

/** National monthly USD of `slugs` (and their derived parts), the location's area prices and BTC's monthly averages. */
export async function getLocalData(loc: LocationDef, slugs?: string[]): Promise<LocalData> {
  const wanted = slugs ? neededSlugs(slugs) : null;
  const [national, btc, area] = await Promise.all([
    query<{ slug: string; month: string; usd: number }>(
      `SELECT slug, to_char(month, 'YYYY-MM-DD') AS month, value_usd::float8 AS usd
       FROM consumer_prices_sats WHERE $1::text[] IS NULL OR slug = ANY($1)`,
      [wanted],
    ),
    query<{ month: string; btc: number }>(`SELECT to_char(month, 'YYYY-MM-DD') AS month, btc_usd::float8 AS btc FROM btc_monthly`),
    // Before the worker has applied migration 007 the table doesn't exist: no area prices then (RPP estimates instead).
    query<{ slug: string; area: string; month: string; usd: number }>(
      `SELECT slug, area, to_char(month, 'YYYY-MM-DD') AS month, value::float8 AS usd
       FROM consumer_prices_area WHERE area = ANY($1) AND ($2::text[] IS NULL OR slug = ANY($2))`,
      [areaCodes(loc), wanted],
    ).catch(() => []),
  ]);
  const data: LocalData = { national: new Map(), area: new Map(), btc: new Map(btc.map((r) => [r.month, r.btc])) };
  for (const r of national) {
    if (!data.national.has(r.slug)) data.national.set(r.slug, new Map());
    data.national.get(r.slug)!.set(r.month, r.usd);
  }
  for (const r of area) {
    if (!data.area.has(r.slug)) data.area.set(r.slug, new Map());
    const bySlug = data.area.get(r.slug)!;
    if (!bySlug.has(r.area)) bySlug.set(r.area, new Map());
    bySlug.get(r.area)!.set(r.month, r.usd);
  }
  return data;
}

/**
 * The chosen "measure from" month ("YYYY-MM", see lib/startDate.ts): the
 * `?from=` query parameter, else the `satmarket_from` cookie (set by the
 * picker), else the default July 2015. Invalid values fall back to the
 * default, out-of-range ones are clamped.
 */
export async function requestFrom(searchParams?: SearchParams): Promise<string> {
  await connection(); // the allowed range depends on today's date: never evaluate it while prerendering
  const params = searchParams ? await searchParams : {};
  if (params.from !== undefined) return parseFrom(params.from);
  const jar = await cookies();
  return parseFrom(jar.get(START_COOKIE)?.value);
}
