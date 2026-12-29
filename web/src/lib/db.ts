/**
 * Postgres connection pool for the web app (server-side only).
 *
 * We create the pool lazily, on first use, so that:
 *   - `next build` works without a database, and
 *   - a missing DATABASE_URL produces a clear error instead of a crash.
 */
import "server-only";
import pg from "pg";

export class DbNotConfiguredError extends Error {
  constructor() {
    super("DATABASE_URL is not set");
  }
}

// In development, Next.js re-runs this module on every code change. Keeping
// the pool on `globalThis` stops us from opening a new pool each time.
const globalForPg = globalThis as unknown as { pgPool?: pg.Pool };

export function getPool(): pg.Pool {
  if (!process.env.DATABASE_URL) throw new DbNotConfiguredError();
  globalForPg.pgPool ??= new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    max: 5,
    // Postgres' JIT compiler turned a 30 ms query (the everyday-prices view joined five times) into 300 ms+ of
    // compile time on every request, and much more on a busy VPS. Our queries are small: never JIT.
    options: "-c jit=off",
    connectionTimeoutMillis: 5_000, // fail fast (-> 503) instead of hanging if the DB is down
  });
  return globalForPg.pgPool;
}

/** Run a query and return its rows. */
export async function query<T extends pg.QueryResultRow>(sql: string, params: unknown[] = []): Promise<T[]> {
  const { rows } = await getPool().query<T>(sql, params);
  return rows;
}
