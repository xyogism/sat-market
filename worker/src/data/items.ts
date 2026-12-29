/**
 * The catalog of everyday things we price in sats. The worker copies this
 * list into the `consumer_items` table on every sync, so to add an item:
 * add an entry here (verify a BLS series ID at https://data.bls.gov/timeseries/<ID>,
 * a FRED one at https://fred.stlouisfed.org/series/<ID>), then restart the
 * worker (a new series makes it fetch that provider's full history once).
 *
 * Three kinds (see db/migrations/archive/001_consumer.sql):
 *   price   - real dollars per unit: BLS average prices ($2.27 a dozen eggs),
 *             FRED series (median home price), USDA, The Economist, the World
 *             Bank, or a sum of other items ("derived", see ../goods.ts).
 *   index   - CPI series: only an index (e.g. 179.7). We anchor it to dollars:
 *             base_usd in base_month (INDEX_BASE_MONTH unless the item sets
 *             its own), moved with the index since then.
 *   curated - hand-researched list prices, see ./subscriptions.ts.
 *
 * `provider` says which fetcher fills the item (src/goods.ts). Quarterly,
 * half-yearly and yearly figures (`frequency`) are held flat for every month
 * of their period, so every item has one value per month like the rest.
 *
 * History: every item covers July 2015 (the first month with BTC daily
 * candles, see FIRST_MONTH in ../goods.ts) to the latest month, unless the
 * product didn't exist yet or the source has holes. Those items say why in
 * `historyNote`, which the item's page shows; splices are explained there too.
 */

const BLS = "U.S. Bureau of Labor Statistics";
const FRED = "Federal Reserve Bank of St. Louis (FRED)";
const blsUrl = (seriesId: string) => `https://data.bls.gov/timeseries/${seriesId}`;
const fredUrl = (seriesId: string) => `https://fred.stlouisfed.org/series/${seriesId}`;

/** CPI items are anchored to their level in this month (unless they set `baseMonth`). */
export const INDEX_BASE_MONTH = "2021-01-01";

export type Category =
  | "overall"
  | "food"
  | "housing"
  | "transportation"
  | "education"
  | "health"
  | "tech"
  | "subscriptions"
  | "benchmarks";

export type Provider = "bls" | "usda" | "fred" | "economist" | "worldbank" | "curated" | "derived";
export type Frequency = "monthly" | "quarterly" | "semiannual" | "annual";

export interface ItemDef {
  slug: string;
  name: string;
  category: Category;
  unit: string;
  kind: "price" | "index" | "curated";
  provider: Provider;
  source: string;
  seriesId?: string;
  sourceUrl?: string;
  /** One line, shown on the page: what exactly does this number mean? */
  description: string;
  /** For kind "index": dollars in the base month, and where that number comes from. */
  baseUsd?: number;
  baseSourceUrl?: string;
  /** For kind "index": anchor month if not INDEX_BASE_MONTH ("YYYY-MM-01"). */
  baseMonth?: string;
  /** How often the source publishes (default monthly). */
  frequency?: Frequency;
  /**
   * BLS only: an older series that covers the months before `seriesId`
   * starts, rescaled to it at the first month both have (see splice() in ../goods.ts).
   */
  spliceSeriesId?: string;
  /** Why the history starts after July 2015, has holes, or is spliced (shown on the page). */
  historyNote?: string;
}

/** A BLS average-price item (real dollars per unit). */
const blsPrice = (
  slug: string,
  name: string,
  category: Category,
  unit: string,
  seriesId: string,
  description: string,
  extra: Partial<ItemDef> = {},
): ItemDef => ({
  slug, name, category, unit, kind: "price", provider: "bls", source: BLS, seriesId, sourceUrl: blsUrl(seriesId), description, ...extra,
});

/** A CPI item: an index anchored to `baseUsd` in the base month. */
const blsIndex = (
  slug: string,
  name: string,
  category: Category,
  seriesId: string,
  baseUsd: number,
  description: string,
  extra: Partial<ItemDef> = {},
): ItemDef => ({
  slug, name, category, unit: "basket", kind: "index", provider: "bls", source: BLS, seriesId, sourceUrl: blsUrl(seriesId), description, baseUsd, ...extra,
});

/** A FRED series in dollars. */
const fred = (
  slug: string,
  name: string,
  category: Category,
  unit: string,
  seriesId: string,
  description: string,
  extra: Partial<ItemDef> = {},
): ItemDef => ({
  slug, name, category, unit, kind: "price", provider: "fred", source: FRED, seriesId, sourceUrl: fredUrl(seriesId), description, ...extra,
});

const curated = (slug: string, name: string, source: string, description: string, extra: Partial<ItemDef> = {}): ItemDef => ({
  slug, name, category: "subscriptions", unit: "month", kind: "curated", provider: "curated", source, description, ...extra,
});

/**
 * What goes into the derived items (see syncDerived in ../goods.ts):
 * slug -> quantity. All components are in this catalog.
 */
export const GROCERY_BAG: Record<string, number> = {
  eggs: 1, // dozen
  milk: 1, // gallon
  "ground-beef": 1, // lb
  chicken: 1, // lb
  bread: 1, // lb
  bananas: 1, // lb
};
export const HOUSEHOLD_BASKET: Record<string, number> = {
  rent: 1, // a median rent
  "grocery-bag": 4, // one bag a week
  gasoline: 50, // gallons, about 1,200 miles at 24 mpg
  electricity: 899, // kWh, EIA's average U.S. household purchase per month (2022)
  netflix: 1,
};
/**
 * Regional and metro BLS average prices, for the web app's location setting
 * (stored in consumer_prices_area; web/src/lib/location.ts picks one per
 * location, and uses BEA Regional Price Parities for items not listed here).
 * The series ID is the national one with the area code swapped in:
 * APU0000708111 (U.S. eggs) -> APU0100708111 (Northeast eggs), APUS49B74714
 * (San Francisco gasoline). BLS publishes food prices only for the 4 Census
 * regions, gasoline and electricity also for these metro areas. Series that
 * don't exist or have no data just come back empty.
 */
export const BLS_REGIONS: Record<string, string> = {
  "0100": "Northeast",
  "0200": "Midwest",
  "0300": "South",
  "0400": "West",
};
export const BLS_METROS: Record<string, string> = {
  S11A: "Boston-Cambridge-Newton",
  S12A: "New York-Newark-Jersey City",
  S12B: "Philadelphia-Camden-Wilmington",
  S23A: "Chicago-Naperville-Elgin",
  S23B: "Detroit-Warren-Dearborn",
  S24A: "Minneapolis-St. Paul-Bloomington",
  S24B: "St. Louis",
  S35A: "Washington-Arlington-Alexandria",
  S35B: "Miami-Fort Lauderdale-West Palm Beach",
  S35C: "Atlanta-Sandy Springs-Roswell",
  S35D: "Tampa-St. Petersburg-Clearwater",
  S35E: "Baltimore-Columbia-Towson",
  S37A: "Dallas-Fort Worth-Arlington",
  S37B: "Houston-The Woodlands-Sugar Land",
  S48A: "Phoenix-Mesa-Scottsdale",
  S48B: "Denver-Aurora-Lakewood",
  S49A: "Los Angeles-Long Beach-Anaheim",
  S49B: "San Francisco-Oakland-Hayward",
  S49C: "Riverside-San Bernardino-Ontario",
  S49D: "Seattle-Tacoma-Bellevue",
  S49E: "San Diego-Carlsbad",
};
/** slug -> which areas BLS publishes it for ("metros" = the regions and BLS_METROS). */
export const AREA_ITEMS: Record<string, "regions" | "metros"> = {
  eggs: "regions",
  milk: "regions",
  "ground-beef": "regions",
  chicken: "regions",
  bread: "regions",
  bananas: "regions",
  coffee: "regions",
  gasoline: "metros",
  electricity: "metros",
};
/** The area version of a national average-price series (APU + 4-character area + item code). */
export const areaSeriesId = (nationalId: string, area: string) => `APU${area}${nationalId.slice(7)}`;

/** Mortgage on the median home: 20% down, 30-year fixed, principal + interest only. */
export const MORTGAGE = { downPayment: 0.2, years: 30 };

export const ITEMS: ItemDef[] = [
  // ---- Overall cost of living ---------------------------------------------------
  {
    slug: "household-basket",
    name: "A month of living",
    category: "overall",
    unit: "month",
    kind: "price",
    provider: "derived",
    source: "Computed from BLS, Census and curated items on this site",
    description:
      "One household month, priced from the items on this site: a median rent, 4 grocery bags (one a week), 50 gallons of gasoline, 899 kWh of electricity (EIA's average U.S. household, 2022) and Netflix Standard. Illustrative, not a full budget.",
    sourceUrl: "https://www.eia.gov/tools/faqs/faq.php?id=97&t=3",
    historyNote:
      "A sum of other items, so it is missing in any month one of them is missing (e.g. October 2025, when BLS published nothing).",
  },
  blsIndex(
    "cpi-basket",
    "Basket of goods",
    "overall",
    "CUUR0000SA0",
    100,
    "What $100 of everyday spending in January 2021 costs: $100 moved with the Consumer Price Index (CPI-U, all items).",
  ),

  // ---- Food: BLS average prices, U.S. city average ------------------------------
  blsPrice("eggs", "Eggs", "food", "dozen", "APU0000708111", "Average U.S. retail price of a dozen grade A large eggs."),
  blsPrice("milk", "Whole milk", "food", "gallon", "APU0000709112", "Average U.S. retail price of a gallon of fresh whole milk."),
  blsPrice("ground-beef", "Ground beef", "food", "lb", "APU0000703112", "Average U.S. retail price of a pound of 100% ground beef."),
  blsPrice("chicken", "Whole chicken", "food", "lb", "APU0000706111", "Average U.S. retail price of a pound of fresh whole chicken."),
  blsPrice("bread", "White bread", "food", "lb", "APU0000702111", "Average U.S. retail price of a pound of white pan bread."),
  blsPrice("bananas", "Bananas", "food", "lb", "APU0000711211", "Average U.S. retail price of a pound of bananas."),
  blsPrice("coffee", "Ground coffee", "food", "lb", "APU0000717311", "Average U.S. retail price of a pound of 100% ground roast coffee.", {
    historyNote:
      "BLS published no U.S. average coffee price for June-August 2018 and October 2018-September 2019 (too few price quotes); those months are missing. There is no replacement series.",
  }),
  {
    slug: "grocery-bag",
    name: "Grocery bag",
    category: "food",
    unit: "bag",
    kind: "price",
    provider: "derived",
    source: "Computed from BLS average prices",
    description:
      "A dozen eggs, a gallon of milk and a pound each of ground beef, whole chicken, white bread and bananas, at BLS U.S. average prices.",
    sourceUrl: "https://www.bls.gov/cpi/factsheets/average-prices.htm",
  },
  {
    slug: "big-mac",
    name: "Big Mac",
    category: "food",
    unit: "burger",
    kind: "price",
    provider: "economist",
    source: "The Economist, Big Mac index",
    seriesId: "USA local_price",
    sourceUrl: "https://github.com/TheEconomist/big-mac-data",
    frequency: "semiannual",
    description:
      "U.S. price of a Big Mac in The Economist's Big Mac index (surveyed every January and July; each survey's price is used until the next).",
  },
  blsIndex(
    "beer",
    "Beer at home",
    "food",
    "CUUR0000SEFW01",
    100,
    "What $100 of beer, ale and malt beverages (bought for home) in January 2021 costs, moved with its CPI index.",
  ),

  // ---- Housing ------------------------------------------------------------------
  blsIndex(
    "rent",
    "Rent",
    "housing",
    "CUUR0000SEHA",
    1_191,
    "The U.S. median gross rent of 2021 ($1,191 a month, Census American Community Survey), moved with the CPI rent of primary residence index.",
    {
      unit: "month",
      baseMonth: "2021-07-01",
      baseSourceUrl: "https://data.census.gov/table/ACSDP1Y2021.DP04",
    },
  ),
  fred(
    "median-home",
    "Median new home",
    "housing",
    "house",
    "MSPUS",
    "Median sales price of houses sold in the U.S. (new homes, Census Bureau and HUD, via FRED). Quarterly: each quarter's price is used for its three months.",
    { frequency: "quarterly" },
  ),
  {
    slug: "mortgage-payment",
    name: "Mortgage payment",
    category: "housing",
    unit: "month",
    kind: "price",
    provider: "fred",
    source: "Computed from FRED (Census/HUD median price, Freddie Mac rate)",
    seriesId: "MSPUS + MORTGAGE30US",
    sourceUrl: fredUrl("MORTGAGE30US"),
    frequency: "monthly",
    description:
      "Monthly principal and interest on the median home with 20% down and a 30-year fixed mortgage at that month's average Freddie Mac rate (no taxes or insurance).",
  },
  blsPrice("electricity", "Electricity", "housing", "kWh", "APU000072610", "Average U.S. household price of one kilowatt-hour of electricity."),
  blsIndex(
    "childcare",
    "Daycare",
    "housing",
    "CUUR0000SEEB03",
    1_000,
    "What $1,000 of day care and preschool in January 2021 costs, moved with its CPI index.",
  ),

  // ---- Transportation -----------------------------------------------------------
  blsPrice("gasoline", "Gasoline", "transportation", "gallon", "APU000074714", "Average U.S. pump price of a gallon of unleaded regular gasoline."),
  blsIndex(
    "new-car",
    "New car",
    "transportation",
    "CUUR0000SETA01",
    40_857,
    "Kelley Blue Book's average new-vehicle transaction price for January 2021 ($40,857), moved with the CPI new-vehicles index.",
    {
      unit: "car",
      baseSourceUrl:
        "https://mediaroom.kbb.com/2021-02-15-Average-New-Vehicle-Prices-Continue-to-Surpass-40-000-Up-More-Than-5-in-January-2021-According-to-Kelley-Blue-Book",
    },
  ),
  blsIndex(
    "used-car",
    "Used cars",
    "transportation",
    "CUUR0000SETA02",
    1_000,
    "What $1,000 of used cars and trucks in January 2021 costs, moved with the CPI used-vehicles index.",
  ),

  // ---- Education ----------------------------------------------------------------
  blsIndex(
    "college-tuition",
    "College tuition",
    "education",
    "CUUR0000SEEB01",
    10_560,
    "A year of in-state tuition and fees at a public four-year college: College Board's 2020-21 average ($10,560), moved with the CPI college tuition and fees index.",
    {
      unit: "year",
      baseSourceUrl: "https://research.collegeboard.org/media/pdf/trends-college-pricing-student-aid-2020.pdf",
    },
  ),
  blsIndex(
    "textbooks",
    "College textbooks",
    "education",
    "CUUR0000SSEA011",
    100,
    "What $100 of college textbooks in January 2021 costs, moved with the CPI college textbooks index.",
  ),

  // ---- Health -------------------------------------------------------------------
  blsIndex(
    "medical-care",
    "Medical care",
    "health",
    "CUUR0000SAM",
    1_000,
    "What $1,000 of medical care in January 2021 costs, moved with the CPI medical-care index.",
  ),
  blsIndex(
    "health-insurance",
    "Health insurance",
    "health",
    "CUUR0000SEME",
    1_000,
    "What $1,000 of health insurance in January 2021 costs, moved with the CPI health insurance index (BLS measures insurers' retained earnings, so it can swing more than premiums).",
  ),

  // ---- Tech and fun -------------------------------------------------------------
  blsIndex(
    "computers",
    "Computers",
    "tech",
    "CUUR0000SEEE01",
    1_000,
    "What $1,000 of computers and peripherals in January 2021 costs, moved with the CPI index for computers, peripherals and smart home assistants.",
  ),
  blsIndex(
    "smartphones",
    "Smartphones",
    "tech",
    "CUUR0000SSEE041",
    1_000,
    "What $1,000 of smartphones in January 2021 costs, moved with the CPI smartphones index (quality-adjusted).",
    {
      spliceSeriesId: "CUUR0000SEEE04",
      historyNote:
        "BLS started the smartphones index in December 2019. Before that we use its parent index, telephone hardware, calculators and other consumer information items (CUUR0000SEEE04), rescaled to match in December 2019.",
    },
  ),
  blsIndex(
    "movie-tickets",
    "Movies, theater, concerts",
    "tech",
    "CUUR0000SS62031",
    100,
    "What $100 of tickets to movies, theaters and concerts in January 2021 costs, moved with its CPI index.",
  ),

  // ---- Subscriptions: curated list prices (history in ./subscriptions.ts) -------
  curated("netflix", "Netflix Standard", "Curated from news reports", "U.S. list price of Netflix's ad-free Standard plan for new subscribers, per month."),
  curated("spotify", "Spotify Premium", "Curated from Spotify and news reports", "U.S. list price of Spotify Premium Individual for new subscribers, per month."),
  curated(
    "youtube-premium",
    "YouTube Premium",
    "Curated from YouTube and news reports",
    "U.S. list price of the individual YouTube Premium plan (YouTube Red until June 2018, monthly billing) for new subscribers.",
    {
      historyNote:
        "Starts October 2015: YouTube's ad-free plan launched as YouTube Red on October 28, 2015 (renamed YouTube Premium in June 2018). There was no generally available plan before.",
    },
  ),
  curated(
    "disney-plus",
    "Disney+ (no ads)",
    "Curated from Disney and news reports",
    "U.S. list price of ad-free Disney+ for new subscribers, per month (called Disney+ Premium since December 2022).",
    { historyNote: "Starts November 2019: Disney+ launched in the U.S. on November 12, 2019." },
  ),
  curated("amazon-prime", "Amazon Prime", "Curated from Amazon and news reports", "U.S. price of an Amazon Prime membership paid monthly, for new members.", {
    historyNote:
      "Starts April 2016: Prime could only be paid yearly ($99) until monthly billing launched on April 17, 2016. The yearly fee is a different price, so it isn't spliced in.",
  }),

  // ---- Benchmarks: work, income, assets ------------------------------------------
  fred(
    "min-wage-hour",
    "An hour of minimum wage",
    "benchmarks",
    "hour",
    "FEDMINNFRWG",
    "The federal minimum wage for one hour of work ($7.25 since July 2009, U.S. Department of Labor via FRED). Its sats value is what an hour of work buys in bitcoin.",
  ),
  fred(
    "median-income",
    "Median household income",
    "benchmarks",
    "year",
    "MEHOINUSA646N",
    "U.S. median household income for a year, in current dollars (Census Current Population Survey via FRED). Each year's figure is used for all its months.",
    { frequency: "annual" },
  ),
  fred(
    "sp500",
    "S&P 500",
    "benchmarks",
    "index point",
    "SP500",
    "The S&P 500 index level (monthly average of daily closes), read as dollars per index unit.",
    {
      historyNote:
        "FRED only carries the last 10 years of the S&P 500 (licensing), so months before November 2016 come from Robert Shiller's monthly S&P composite data (Yale), the same monthly average of daily closes (identical to FRED where both exist).",
    },
  ),
  {
    slug: "gold",
    name: "Gold",
    category: "benchmarks",
    unit: "troy ounce",
    kind: "price",
    provider: "worldbank",
    source: "World Bank Commodity Price Data (Pink Sheet)",
    seriesId: "Gold ($/troy oz)",
    sourceUrl: "https://www.worldbank.org/en/research/commodity-markets",
    description: "Monthly average gold price per troy ounce (World Bank Pink Sheet, based on the London fixing).",
  },
  {
    slug: "live-cattle",
    name: "Live cattle",
    category: "benchmarks",
    unit: "100 lb live weight",
    kind: "price",
    provider: "usda",
    source: "USDA Agricultural Marketing Service",
    seriesId: "LM_CT150",
    sourceUrl: "https://mymarketnews.ams.usda.gov/viewReport/2477",
    description:
      "Fed steers, price per 100 lb live weight: monthly average of USDA's 5-area weekly weighted average (cash trades, weighted by head count).",
  },
];

/** Every regional / metro series we ask BLS for: [slug, area, series id]. */
export function areaSeries(items: ItemDef[] = ITEMS): [string, string, string][] {
  const out: [string, string, string][] = [];
  for (const it of items) {
    const scope = AREA_ITEMS[it.slug];
    if (!scope || !it.seriesId) continue;
    const areas = [...Object.keys(BLS_REGIONS), ...(scope === "metros" ? Object.keys(BLS_METROS) : [])];
    for (const area of areas) out.push([it.slug, area, areaSeriesId(it.seriesId, area)]);
  }
  return out;
}
