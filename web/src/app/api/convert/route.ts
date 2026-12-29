/**
 * GET /api/convert?usd=1000   (default: 1000)
 *
 * What a dollar amount costs in sats today, and what it cost 1, 2 and 5 years
 * ago (BTC daily close nearest each date; horizons without data are left out):
 *   { "usd": 1000, "sats": 1200051.03, "btc": 0.0120005103, "btcUsd": 83329.79,
 *     "asOf": "2026-10-07T20:37:00.000Z",
 *     "history": [{ "label": "1 year ago", "date": "2025-10-07T00:00:00.000Z",
 *                   "btcUsd": 121393.95, "sats": 823764.28 }, ...] }
 */
import type { NextRequest } from "next/server";
import { databaseError, jsonError } from "@/lib/api";
import { parseUsd, usdToSats } from "@/lib/convert";
import { SATS_PER_BTC } from "@/lib/format";
import { getConverterPrices } from "@/lib/queries";

export async function GET(req: NextRequest) {
  const usd = parseUsd(req.nextUrl.searchParams.get("usd") ?? "1000");
  if (usd === null) return jsonError(400, "usd must be a positive number, e.g. ?usd=1000");

  try {
    const prices = await getConverterPrices();
    if (!prices) return jsonError(404, "No BTC price data yet");

    const sats = usdToSats(usd, prices.btcUsd);
    return Response.json({
      usd,
      sats,
      btc: sats / SATS_PER_BTC,
      btcUsd: prices.btcUsd,
      asOf: prices.asOf,
      history: prices.history.map((h) => ({ ...h, sats: usdToSats(usd, h.btcUsd) })),
    });
  } catch (err) {
    return databaseError(err);
  }
}
