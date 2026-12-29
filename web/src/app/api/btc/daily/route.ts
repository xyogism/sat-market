/**
 * GET /api/btc/daily
 *
 * Every BTC daily close (UTC candles, Coinbase), oldest first, in a compact
 * form: { "closes": [[16636, 280], [16637, 278.5], ...] } where each pair is
 * [day, close in USD] and `day` counts days since 1970-01-01 (multiply by
 * 86,400 for a unix timestamp). The last pair is today's open candle, i.e.
 * the latest price.
 *
 * The data only changes slowly, so the response may be cached for an hour
 * by browsers and CDNs (and served stale for a day while refreshing).
 */
import { databaseError } from "@/lib/api";
import { getBtcDailyCloses } from "@/lib/queries";

export async function GET() {
  try {
    const closes = await getBtcDailyCloses();
    return Response.json(
      { closes },
      { headers: { "Cache-Control": "public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400" } },
    );
  } catch (err) {
    return databaseError(err);
  }
}
