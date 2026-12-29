# Sat Market: Pricing Life on a Bitcoin Standard

Sat Market prices **everyday life in satoshis** and lets anyone try the
**Bitcoin Standard calculator**: what would your net worth be if every
paycheck had gone into bitcoin?

```
price_sats = price_usd / btc_usd * 100,000,000
```

The site is fully public. There is no sign-in, no account and no server-side
storage of anything a visitor types: the calculator runs in the browser
(scenarios and share links live in `localStorage` / the URL hash), and the
NECTA Map demo asks mempool.space directly from the browser and stores nothing.

## What's on the site

| Route | What |
| --- | --- |
| `/` | The pitch, the BTC price, the calculator teaser, everyday prices, a dollars -> sats converter |
| `/goods`, `/goods/<slug>` | Everyday prices (groceries, gasoline, rent, cars, subscriptions...) in sats and USD, monthly since 2015, with sources |
| `/goods/lecture` | "Living on a bitcoin standard": then vs. today, item by item |
| `/present` | The same story as a slide deck (lecture mode) |
| `/standard` | The Bitcoin Standard calculator (History) |
| `/standard/projections` | Projections and saved scenarios (browser only) |
| `/standard/analysis` | Sensitivity of the result to the inputs |
| `/standard/flows` | NECTA Map demo: paste a bitcoin address / xpub / descriptor, see its balance and transactions (watch-only, nothing stored) |
| `/api/btc/daily`, `/api/convert`, `/api/goods/<slug>` | Public read-only JSON for the pages above |

## Architecture

```
caddy (HTTPS) -> web (Next.js 16, App Router)  -> db (Postgres 16 + TimescaleDB)
                 worker (Node/TS, tsx)          -> db
```

- **web/**: Next.js app. All SQL is in `web/src/lib/queries.ts`; the calculator
  engine is in `web/src/lib/standard/` (pure TypeScript, runs in the browser and
  in a web worker); the NECTA Map demo is `web/src/components/necta/NectaDemo.tsx`
  with the watch-only libraries in `web/src/lib/necta/` (it refuses private keys
  and seeds). Fonts are self-hosted (Geist, `web/src/app/fonts/`): no request to
  Google Fonts.
- **worker/**: fills the database with public data only: BTC 1-minute and daily
  candles (Coinbase), everyday prices (BLS, FRED, USDA, The Economist, World Bank,
  curated subscription prices) and yearly BLS income figures for the calculator
  presets.
- **db/init.sql**: the schema (price tables only). Old migrations are in
  `db/migrations/archive/` for reference; nothing here drops the old tables of an
  existing database.

Pages that read the database stream it in inside `<Suspense>` and degrade on their
own when it's unreachable (an empty state instead of an error); the NECTA Map demo
doesn't need the database at all.

## Local development

```bash
cp .env.example .env                     # POSTGRES_PASSWORD, DATABASE_URL
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d db
cd worker && npm ci && npm run backfill  # BTC since 2015, everyday prices, income data
cd ../web && npm ci && npm run dev       # http://localhost:3000
```

Checks: `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` in
`web/`; `npm run typecheck` and `npm test` in `worker/`.

## Backfilling data

```bash
npm run backfill                    # everything (resumable)
npm run backfill -- btc             # only BTC
npm run backfill -- goods [--full]  # everyday prices
npm run backfill -- income [--full] # BLS income presets
```

## Environment variables

See `.env.example`. Names only: `POSTGRES_PASSWORD`, `DATABASE_URL`,
`BLS_API_KEY` (optional), `BACKFILL_MINUTE_DAYS`, `MINUTE_RETENTION_DAYS`,
`REFRESH_INTERVAL_SEC`, `WEB_PORT` (dev), `WEB_MEM_LIMIT`, `WEB_NODE_OPTIONS`.

## Deploying

```bash
git clone https://github.com/xyogism/sat-market.git && cd sat-market
cp .env.example .env && nano .env   # strong POSTGRES_PASSWORD (openssl rand -hex 24)
docker compose up -d --build
docker compose logs -f worker       # watch the initial backfill
```

`db/init.sql` only runs on an empty volume. Backups:
`docker compose exec db pg_dump -U satmarket -Fc satmarket > satmarket-$(date +%F).dump`.

## Later

A simple, optional sign-in may come back to connect visitors with the wider
ecosystem (the header keeps a slot for it, `data-slot="account"` in
`web/src/app/layout.tsx`). Until then nothing about visitors is stored.
