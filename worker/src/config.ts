/**
 * All configuration comes from environment variables, read in ONE place so
 * it's easy to see what the worker needs.
 *
 * Locally: put them in the repo-root `.env` file (see `.env.example`).
 * In Docker: docker-compose.yml passes them in.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";

// When running locally with `npm run ...`, load ../.env (repo root) if present.
// Node 20.12+ has this built in, so no `dotenv` package is needed.
const rootEnv = resolve(import.meta.dirname, "../../.env");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

function int(value: string | undefined, fallback: number): number {
  const n = Number.parseInt(value ?? "", 10);
  return Number.isFinite(n) ? n : fallback;
}

export const config = {
  /** Postgres connection string, e.g. postgres://satmarket:pw@localhost:5432/satmarket */
  databaseUrl: process.env.DATABASE_URL ?? "",

  /**
   * BLS (U.S. Bureau of Labor Statistics) API key. Optional: without it the
   * public API still works, with lower daily limits (plenty for one fetch a day).
   * Free registration: https://data.bls.gov/registrationEngine/
   */
  blsApiKey: process.env.BLS_API_KEY?.trim() || "",

  /**
   * Keep 1-minute bars for this many days (older chunks are dropped once a
   * day). Never less than BACKFILL_MINUTE_DAYS + 7, so the startup backfill
   * doesn't re-fetch what was just dropped.
   */
  minuteRetentionDays: Math.max(
    int(process.env.MINUTE_RETENTION_DAYS, 35),
    int(process.env.BACKFILL_MINUTE_DAYS, 30) + 7,
  ),

  /** How far back a 1-minute BTC backfill goes by default (overridable on the command line). */
  backfillMinuteDays: int(process.env.BACKFILL_MINUTE_DAYS, 30),

  /** How often the refresh loop runs, in seconds. */
  refreshIntervalSec: int(process.env.REFRESH_INTERVAL_SEC, 60),
};

/** Stop with a clear message if the database URL is missing. */
export function requireDatabaseUrl(): string {
  if (!config.databaseUrl) {
    console.error(
      "DATABASE_URL is not set. Copy .env.example to .env and fill it in " +
        "(or run inside docker compose, which sets it for you).",
    );
    process.exit(1);
  }
  return config.databaseUrl;
}
