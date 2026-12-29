/**
 * "Query from my browser": the wallet's own Esplora server is asked DIRECTLY by the user's browser, so
 * the addresses never touch Sat Market's server. Needs the node to answer CORS requests from this site
 * (README: "Your own blockchain server", with sample electrs / nginx config) and, because this site is
 * HTTPS, an HTTPS node (browsers block plain http:// from an https:// page, except localhost).
 *
 * Client-safe (no server-only imports): used by NectaProvider and the "Test connection" button.
 */
import { addressStatsVia, addressTxsVia, type EsploraGetter } from "./esploraShapes";
import type { ChainApi } from "./scan";

/** Max requests per second from this browser to one node (a personal node can take more than a public one). */
const BROWSER_RPS = 8;

function limiter(rps: number) {
  let next = 0;
  return async () => {
    const now = Date.now();
    const slot = Math.max(now, next);
    next = slot + 1000 / rps;
    if (slot > now) await new Promise((r) => setTimeout(r, slot - now));
  };
}

export class BrowserSourceError extends Error {}

/** A getter for `base` with a small request spacing, short in-memory cache and readable errors. */
export function browserGetter(base: string, signal?: AbortSignal, fetchImpl: typeof fetch = fetch): EsploraGetter {
  const wait = limiter(BROWSER_RPS);
  const cache = new Map<string, { expires: number; value: unknown }>();
  return async <T,>(path: string, ttlMs: number): Promise<T> => {
    const hit = cache.get(path);
    if (hit && hit.expires > Date.now()) return hit.value as T;
    await wait();
    let res: Response;
    try {
      res = await fetchImpl(base + path, { headers: { accept: "application/json" }, cache: "no-store", redirect: "error", signal });
    } catch (err) {
      if ((err as Error)?.name === "AbortError") throw err;
      throw new BrowserSourceError(
        "Your browser couldn't reach that server. Check the URL, that it's HTTPS (an https:// page can't call plain http://), and that the server sends CORS headers (Access-Control-Allow-Origin) for this site.",
      );
    }
    if (res.status === 404) throw new BrowserSourceError("Not found on your server.");
    if (!res.ok) throw new BrowserSourceError(`Your server answered ${res.status}.`);
    const value = (await (path.startsWith("/blocks/tip/height") ? res.text().then(Number) : res.json())) as T;
    cache.set(path, { expires: Date.now() + ttlMs, value });
    return value;
  };
}

/** Public Esplora servers that answer browsers (CORS *), in the order tried by "Query from my browser" without an own server. */
export const PUBLIC_BROWSER_BASES = ["https://mempool.space/api", "https://blockstream.info/api"];

/** The first base that answers wins and is tried first next time; a base that fails (rate limit, down, blocked) hands over to the next. 404 is an answer. */
export function failoverGetter(bases: string[], signal?: AbortSignal, fetchImpl?: typeof fetch): EsploraGetter {
  const getters = bases.map((b) => browserGetter(b, signal, fetchImpl));
  let first = 0;
  return async <T,>(path: string, ttlMs: number): Promise<T> => {
    let last: unknown;
    const start = first; // fixed for this call: another call may move `first` meanwhile
    for (let i = 0; i < getters.length; i++) {
      const idx = (start + i) % getters.length;
      try {
        const v = await getters[idx]<T>(path, ttlMs);
        first = idx;
        return v;
      } catch (err) {
        if ((err as Error)?.name === "AbortError" || /^Not found/.test((err as Error)?.message ?? "")) throw err;
        last = err;
      }
    }
    throw last instanceof Error ? new BrowserSourceError(`No public chain server answered your browser (${bases.map((b) => new URL(b).host).join(", ")}). ${last.message}`) : last;
  };
}

/** "Query from my browser" to the public servers (no own node): the addresses go from this browser to mempool.space / blockstream.info, never through Sat Market's server. */
export function publicBrowserChainApi(signal?: AbortSignal, fetchImpl?: typeof fetch): ChainApi {
  return chainApiOver(failoverGetter(PUBLIC_BROWSER_BASES, signal, fetchImpl));
}

/** A ChainApi (what scanWallet needs) over the user's own server, from the browser. */
export function browserChainApi(base: string, signal?: AbortSignal, fetchImpl?: typeof fetch): ChainApi {
  return chainApiOver(browserGetter(base, signal, fetchImpl));
}

function chainApiOver(get: EsploraGetter): ChainApi {
  return {
    async stats(addresses) {
      const stats: Record<string, import("./types").AddressStats> = {};
      const errors: Record<string, string> = {};
      // A few at a time; the getter spaces the requests.
      for (let i = 0; i < addresses.length; i += 8) {
        await Promise.all(
          addresses.slice(i, i + 8).map(async (a) => {
            try {
              stats[a] = await addressStatsVia(get, a);
            } catch (err) {
              if ((err as Error)?.name === "AbortError") throw err;
              errors[a] = (err as Error).message;
            }
          }),
        );
      }
      return { stats, errors };
    },
    txs: (address, max) => addressTxsVia(get, address, max),
  };
}

/** "Test connection" for the browser option: the block height and a lookup of a well-known address. */
export async function testBrowserSource(base: string, fetchImpl?: typeof fetch): Promise<{ ok: boolean; tipHeight?: number; sampleOk?: boolean; error?: string }> {
  const get = browserGetter(base, undefined, fetchImpl);
  try {
    const tip = Number(await get<number>("/blocks/tip/height", 0));
    if (!Number.isInteger(tip) || tip < 1) return { ok: false, error: "The server answered, but /blocks/tip/height isn't a block height: is this an Esplora API URL?" };
    try {
      await addressStatsVia(get, "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa");
      return { ok: true, tipHeight: tip, sampleOk: true };
    } catch {
      return { ok: true, tipHeight: tip, sampleOk: false, error: "The block height works, but address lookups don't (is the address index enabled?)." };
    }
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}
