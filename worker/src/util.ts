/** Small helpers shared by the rest of the worker. */

export const MINUTE = 60_000;
export const DAY = 24 * 60 * MINUTE;

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** "2024-05-01T13:00:00.000Z" -> "2024-05-01" */
export const isoDate = (d: Date) => d.toISOString().slice(0, 10);

/** Midnight UTC of the given date. */
export function startOfUtcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/**
 * fetch() + JSON parsing that retries on network errors, HTTP 429 (rate
 * limited) and 5xx server errors, waiting longer each time (exponential
 * backoff: 1s, 2s, 4s, ...). Other HTTP errors (e.g. 401 bad API key) are
 * thrown immediately because retrying won't help.
 *
 * `init` is passed on to fetch(), e.g. to send a POST with a JSON body:
 *   fetchJson(url, { method: "POST", body: JSON.stringify(payload) })
 * (a JSON body automatically gets a Content-Type: application/json header).
 */
export async function fetchJson<T>(url: string, init: RequestInit = {}, retries = 5): Promise<T> {
  return (await (await fetchOk(url, init, retries)).json()) as T;
}

/** Like fetchJson, for text (CSV, HTML). */
export async function fetchText(url: string, init: RequestInit = {}, retries = 5): Promise<string> {
  return (await fetchOk(url, init, retries)).text();
}

/** Like fetchJson, for binary files (e.g. an Excel workbook). */
export async function fetchBytes(url: string, init: RequestInit = {}, retries = 5): Promise<Uint8Array> {
  return new Uint8Array(await (await fetchOk(url, init, retries)).arrayBuffer());
}

/** fetch() with the retry policy above; resolves to a 2xx response. */
async function fetchOk(url: string, init: RequestInit, retries: number): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const backoff = async (reason: string) => {
      if (attempt >= retries) throw new Error(`${reason} for ${redact(url)} (gave up after ${retries} retries)`);
      const wait = 1000 * 2 ** attempt;
      console.warn(`  ${reason}, retrying in ${wait / 1000}s...`);
      await sleep(wait);
    };

    let res: Response;
    try {
      res = await fetch(url, {
        ...init,
        headers: {
          "User-Agent": "satmarket/0.1 (+https://satmarket.world)",
          ...(typeof init.body === "string" ? { "Content-Type": "application/json" } : {}),
          ...(init.headers as Record<string, string> | undefined),
        },
        signal: AbortSignal.timeout(60_000), // don't hang forever
      });
    } catch (err) {
      await backoff(`network error (${(err as Error).message})`);
      continue;
    }

    if (res.ok) return res;
    if (res.status === 429 || res.status >= 500) {
      await backoff(`HTTP ${res.status}`);
      continue;
    }
    throw new HttpError(res.status, `HTTP ${res.status} for ${redact(url)}: ${(await res.text()).slice(0, 300)}`);
  }
}

/** A non-retryable HTTP error (4xx other than 429), with its status code. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Hide API keys before printing a URL in logs. */
export function redact(url: string): string {
  return url.replace(/apiKey=[^&]+/i, "apiKey=***");
}
