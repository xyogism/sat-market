/**
 * GET /api/goods/eggs?range=1y|5y|10y|all   (default: all)
 *
 * One item: its newest value (same fields as /api/goods), its monthly
 * history as { time, usd, sats } points (time = first of the month, unix
 * seconds, oldest first) and, for subscriptions, the researched price
 * changes with their sources:
 *   { "item": {...}, "range": "all", "points": [...], "priceChanges": [...] }
 * `&loc=ca` / `&loc=san-francisco`: the local item and points (see /api/goods).
 * `&from=2020-03`: measure "since" from March 2020; `range=from` returns the
 * history starting there (see /api/goods).
 */
import type { NextRequest } from "next/server";
import { databaseError, jsonError } from "@/lib/api";
import { isGoodsRange, normalizeSlug } from "@/lib/goods";
import { findLocation, localHistory, localizeItems } from "@/lib/location";
import { getLocalData } from "@/lib/locationServer";
import { fromDate, parseFrom } from "@/lib/startDate";
import { getGoodsHistory, getGoodsItem, getPriceChanges } from "@/lib/queries";

export async function GET(req: NextRequest, ctx: RouteContext<"/api/goods/[slug]">) {
  const slug = normalizeSlug((await ctx.params).slug);
  if (!slug) return jsonError(400, "Invalid item");

  const range = req.nextUrl.searchParams.get("range") ?? "all";
  if (!isGoodsRange(range)) return jsonError(400, "range must be one of 1y, 5y, 10y, from, all");
  const locId = req.nextUrl.searchParams.get("loc");
  const loc = locId && locId !== "us" ? findLocation(locId) : null;
  if (locId && locId !== "us" && !loc) return jsonError(400, `Unknown location "${locId}"`);

  const from = parseFrom(req.nextUrl.searchParams.get("from"));
  const fromD = fromDate(from);
  try {
    const [item, points, priceChanges] = await Promise.all([
      getGoodsItem(slug, fromD),
      getGoodsHistory(slug, range, fromD),
      getPriceChanges(slug),
    ]);
    if (!item) return jsonError(404, `Unknown item "${slug}"`);
    if (loc) {
      const data = await getLocalData(loc, [slug]);
      return Response.json({ location: { id: loc.id, name: loc.name }, from, item: localizeItems([item], loc, data, fromD)[0], range, points: localHistory(slug, loc, data, range, fromD), priceChanges });
    }
    return Response.json({ from, item, range, points, priceChanges });
  } catch (err) {
    return databaseError(err);
  }
}
