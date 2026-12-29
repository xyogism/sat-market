/**
 * Page titles, descriptions and OpenGraph tags (pure functions, unit-tested).
 *
 * Every page type builds its metadata here, so each URL gets a unique,
 * descriptive <title> (the layout adds " · Sat Market") and description, plus
 * the same text as OpenGraph / Twitter card tags and a canonical link.
 */
import type { Metadata } from "next";

export const SITE_NAME = "Sat Market";
/** The site's own title (home page, default title, social cards). */
export const SITE_TITLE = "Sat Market: Pricing Life on a Bitcoin Standard";
export const SITE_DESCRIPTION =
  "What life costs in sats, and what your net worth would be on a bitcoin standard: everyday prices in bitcoin since 2015, a Bitcoin Standard calculator that runs in your browser, and a lecture on living on a bitcoin standard.";
/** The canonical origin, for absolute OpenGraph / canonical URLs. Override with SITE_URL when serving elsewhere. */
export const DEFAULT_SITE_URL = "https://satmarket.world";

export interface PageMetaInput {
  title: string;
  description: string;
  /** Canonical path (with query string if the query changes the content), e.g. "/goods?loc=texas". Omit in layouts that children inherit from. */
  path?: string;
  /** Keep the page out of search results (accounts, soft states). */
  noindex?: boolean;
}

/** Metadata with OpenGraph + Twitter tags and a canonical link. `title` is the bare title (no site suffix). */
export function pageMeta({ title, description, path, noindex }: PageMetaInput): Metadata {
  return {
    title,
    description,
    ...(path ? { alternates: { canonical: path } } : {}),
    openGraph: { title: `${title} · ${SITE_NAME}`, description, ...(path ? { url: path } : {}), siteName: SITE_NAME, type: "website", locale: "en_US" },
    twitter: { card: "summary", title: `${title} · ${SITE_NAME}`, description },
    ...(noindex ? { robots: { index: false, follow: true } } : {}),
  };
}

export interface GoodsMetaItem {
  name: string;
  unit: string;
  category: string;
  sats: number | null;
  usd: number | null;
  month: string | null;
}

/** /goods/[slug]. */
export function goodsItemMeta(slug: string, item: GoodsMetaItem | null): Metadata {
  if (!item) {
    return pageMeta({
      title: "Everyday prices in sats: item not found",
      description: "This everyday item isn't tracked. See what rent, groceries, fuel and subscriptions cost in sats.",
      path: `/goods/${slug}`,
      noindex: true,
    });
  }
  const now =
    item.sats !== null && item.usd !== null
      ? ` Latest: ${Math.round(item.sats).toLocaleString("en-US")} sats ($${item.usd.toLocaleString("en-US", { maximumFractionDigits: 2 })}) per ${item.unit}.`
      : "";
  return pageMeta({
    title: `${item.name} price in sats`,
    description: `What ${item.name.toLowerCase()} costs in the U.S. in bitcoin (sats) and in dollars, month by month since 2015, with the change over 1, 5 and 10 years and the source of every number.${now}`,
    path: `/goods/${slug}`,
  });
}
