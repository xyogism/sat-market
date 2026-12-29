/**
 * Hand-researched U.S. list prices of popular subscriptions.
 *
 * There is no API for "what did Netflix cost in March 2022?", so this file
 * is the source of truth: every price change below was checked against a
 * company announcement or a major news outlet, linked in `sourceUrl`.
 * If a change couldn't be verified, it is NOT here.
 *
 * Rules:
 *   - Prices are the monthly U.S. list price for NEW subscribers, before tax,
 *     billed through the provider's own website (app-store billing costs more).
 *   - `effective` is the day the new price applied to new subscribers.
 *     Existing subscribers usually moved over 1-2 months later, on their
 *     billing date.
 *   - The first entry of each item is either the price already in effect on
 *     2015-07-01, the start of our data window (the first month with BTC
 *     daily candles), or the day the product launched in the U.S. (YouTube
 *     Red, Prime monthly billing, Disney+): no price exists before that, so
 *     the item's history starts later (see `historyNote` in ./items.ts).
 *   - Every entry cites the announcement or a major outlet reporting it.
 *
 * The worker turns this into one value per month (the price in effect on the
 * last day of the month, or today for the current month) and also copies the
 * list into the `curated_prices` table so the web app can show the sources.
 *
 * Bump SUBSCRIPTIONS_VERSION whenever you edit the data, then run
 * `npm run backfill -- goods --full`.
 */
export const SUBSCRIPTIONS_VERSION = "2026-10-09";

export interface PriceChange {
  /** "YYYY-MM-DD" */
  effective: string;
  usd: number;
  sourceName: string;
  sourceUrl: string;
  note?: string;
}

/** Keyed by item slug (see ./items.ts). Oldest change first. */
export const SUBSCRIPTION_PRICES: Record<string, PriceChange[]> = {
  netflix: [
    {
      effective: "2015-07-01",
      usd: 8.99,
      sourceName: "CBC News",
      sourceUrl: "https://www.cbc.ca/news/business/netflix-hikes-monthly-subscription-price-by-1-for-new-customers-1.3262962",
      note: "Standard (HD, two screens) price for new members since the tiers were introduced in May 2014.",
    },
    {
      effective: "2015-10-08",
      usd: 9.99,
      sourceName: "CNN Money",
      sourceUrl: "https://money.cnn.com/2015/10/08/media/netflix-raising-price-standard-plan/index.html",
      note: "New subscribers right away; existing members kept $8.99 for a year.",
    },
    {
      effective: "2017-10-05",
      usd: 10.99,
      sourceName: "CNBC",
      sourceUrl: "https://www.cnbc.com/2017/10/05/netflix-is-raising-its-prices-on-some-plans.html",
    },
    {
      effective: "2019-01-15",
      usd: 12.99,
      sourceName: "NPR",
      sourceUrl: "https://www.npr.org/2019/01/15/685741087/netflix-increases-subscription-prices-as-it-churns-out-original-content",
    },
    {
      effective: "2020-10-29",
      usd: 13.99,
      sourceName: "CNBC",
      sourceUrl: "https://www.cnbc.com/2020/10/29/netflix-raises-prices-of-its-standard-and-premium-monthly-plans.html",
    },
    {
      effective: "2022-01-14",
      usd: 15.49,
      sourceName: "CNBC",
      sourceUrl: "https://www.cnbc.com/2022/01/14/netflix-raises-prices-in-us-and-canada-stock-pops.html",
    },
    {
      effective: "2025-01-21",
      usd: 17.99,
      sourceName: "CNBC",
      sourceUrl: "https://www.cnbc.com/2025/01/21/netflix-raises-prices.html",
    },
    {
      effective: "2026-03-26",
      usd: 19.99,
      sourceName: "Variety",
      sourceUrl: "https://variety.com/2026/tv/news/netflix-raising-prices-second-time-in-a-year-1236700999/",
    },
  ],

  spotify: [
    {
      effective: "2015-07-01",
      usd: 9.99,
      sourceName: "The Verge",
      sourceUrl: "https://www.theverge.com/2023/7/24/23805364/spotify-us-price-increase-10-99-a-month-9-99-month-twelve-years",
      note: "$9.99 since the U.S. launch in 2011; unchanged until July 2023.",
    },
    {
      effective: "2023-07-24",
      usd: 10.99,
      sourceName: "Spotify Newsroom",
      sourceUrl: "https://newsroom.spotify.com/2023-07-24/adjusting-our-spotify-premium-prices/",
    },
    {
      effective: "2024-06-03",
      usd: 11.99,
      sourceName: "Spotify Newsroom",
      sourceUrl: "https://newsroom.spotify.com/2024-06-03/adjusting-spotify-premium-prices-in-the-us/",
    },
    {
      effective: "2026-01-15",
      usd: 12.99,
      sourceName: "Reuters",
      sourceUrl:
        "https://www.reuters.com/business/spotify-raise-premium-subscription-price-1299-month-select-markets-2026-01-15/",
      note: "New subscribers immediately; existing subscribers from their February billing date.",
    },
  ],

  "youtube-premium": [
    {
      effective: "2015-10-28",
      usd: 9.99,
      sourceName: "TechCrunch",
      sourceUrl: "https://techcrunch.com/2015/10/21/youtube-red/",
      note: "Launched as YouTube Red (ad-free YouTube + Google Play Music); no generally available plan before this.",
    },
    {
      effective: "2018-06-18",
      usd: 11.99,
      sourceName: "YouTube Blog",
      sourceUrl: "https://blog.youtube/news-and-events/youtube-music-and-youtube-premium/",
      note: "YouTube Red renamed YouTube Premium, $11.99 for new members; existing Red members kept $9.99.",
    },
    {
      effective: "2023-07-20",
      usd: 13.99,
      sourceName: "Ars Technica",
      sourceUrl: "https://arstechnica.com/gadgets/2023/07/youtube-premium-gets-a-2-price-increase-now-13-99-a-month/",
    },
    {
      effective: "2026-04-10",
      usd: 15.99,
      sourceName: "Reuters",
      sourceUrl:
        "https://www.reuters.com/business/media-telecom/youtube-raises-subscription-prices-us-first-time-3-years-2026-04-10/",
    },
  ],

  "disney-plus": [
    {
      effective: "2019-11-12",
      usd: 6.99,
      sourceName: "CNBC",
      sourceUrl: "https://www.cnbc.com/2019/04/11/disney-plus-will-be-available-starting-november-12-for-6point99-a-month.html",
      note: "U.S. launch price (November 12, 2019); unchanged until March 2021.",
    },
    {
      effective: "2021-03-26",
      usd: 7.99,
      sourceName: "MacRumors",
      sourceUrl: "https://www.macrumors.com/2021/03/24/disney-plus-price-increase/",
    },
    {
      effective: "2022-12-08",
      usd: 10.99,
      sourceName: "Disney+ Press",
      sourceUrl: "https://press.disneyplus.com/ad-supported-disney-plus-plan-now-available-in-the-us",
      note: "Ad-free plan renamed Disney+ Premium; a $7.99 plan with ads launched the same day.",
    },
    {
      effective: "2023-10-12",
      usd: 13.99,
      sourceName: "CNBC",
      sourceUrl: "https://www.cnbc.com/2023/08/09/disney-to-raise-disney-price-for-ad-free-plan-in-september.html",
    },
    {
      effective: "2024-10-17",
      usd: 15.99,
      sourceName: "Variety",
      sourceUrl: "https://variety.com/2024/streaming/news/price-increase-disney-plus-hulu-espn-plus-2024-1236096956/",
    },
    {
      effective: "2025-10-21",
      usd: 18.99,
      sourceName: "The Verge",
      sourceUrl: "https://www.theverge.com/news/783489/disney-plus-streaming-subscription-price-increase",
    },
    {
      effective: "2026-09-23",
      usd: 21.49,
      sourceName: "MacRumors",
      sourceUrl: "https://www.macrumors.com/2026/09/23/disney-plus-hulu-price-increase/",
    },
  ],

  "amazon-prime": [
    {
      effective: "2016-04-17",
      usd: 10.99,
      sourceName: "Wired",
      sourceUrl: "https://www.wired.com/2016/04/amazon-prime-now-available-month-without-shipping/",
      note: "Monthly billing launched; before this Prime was sold only as a $99 annual membership.",
    },
    {
      effective: "2018-01-19",
      usd: 12.99,
      sourceName: "CNET",
      sourceUrl: "https://www.cnet.com/tech/services-and-software/amazon-raises-us-monthly-prime-subscription-18-percent/",
      note: "New monthly members right away; existing ones after February 18, 2018.",
    },
    {
      effective: "2022-02-18",
      usd: 14.99,
      sourceName: "The Verge",
      sourceUrl: "https://www.theverge.com/2022/2/3/22916438/amazon-prime-price-increase-139-us",
      note: "Still $14.99 per Amazon's help page as of October 2026.",
    },
  ],
};
