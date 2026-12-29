/**
 * GET /api/goods
 *
 * Every everyday item with its newest monthly price in USD and sats, e.g.
 *   { "items": [{ "slug": "eggs", "name": "Eggs", "unit": "dozen", "kind": "price",
 *                 "seriesId": "APU0000708111", "month": "2026-08-01",
 *                 "usd": 2.272, "sats": 3269.66, "btcUsd": 69487.39,
 *                 "change1ySats": 0.047, "change5ySats": -0.126, "change10ySats": ...,
 *                 "firstMonth": "2015-07-01", "firstUsd": ..., "firstSats": ...,
 *                 "changeStartSats": ..., "changeStartUsd": ..., "historyNote": null, ... }, ...] }
 *
 * `btcUsd` is the average BTC daily close of that month; sats = usd / btcUsd * 1e8.
 *
 * `?loc=ca` (a state) or `?loc=san-francisco` (a metro, see lib/locationData.ts):
 * every item's fields are the LOCAL prices, plus `national` (the U.S. figures)
 * and `local` (method, estimate flag and note; see lib/location.ts).
 *
 * `?from=2020-03` measures every "first" value and "since" change from March
 * 2020 (items whose data starts later use their own first month; invalid
 * values fall back to 2015-07, out-of-range ones are clamped). `from` in the
 * response says which month was used.
 */
import type { NextRequest } from "next/server";
import { databaseError, jsonError } from "@/lib/api";
import { findLocation, localizeItems } from "@/lib/location";
import { getLocalData } from "@/lib/locationServer";
import { getGoodsLatest } from "@/lib/queries";
import { fromDate, parseFrom } from "@/lib/startDate";

export async function GET(req: NextRequest) {
  const locId = req.nextUrl.searchParams.get("loc");
  const loc = locId && locId !== "us" ? findLocation(locId) : null;
  if (locId && locId !== "us" && !loc) return jsonError(400, `Unknown location "${locId}"`);
  const from = parseFrom(req.nextUrl.searchParams.get("from"));
  try {
    const items = await getGoodsLatest(undefined, fromDate(from));
    return Response.json({ location: loc ? { id: loc.id, name: loc.name } : null, from, items: loc ? localizeItems(items, loc, await getLocalData(loc), fromDate(from)) : items });
  } catch (err) {
    return databaseError(err);
  }
}
