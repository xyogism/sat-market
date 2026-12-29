/**
 * Cached "does this everyday item exist?" lookup for proxy.ts (real 404s for
 * /goods/<unknown slug>). Server only.
 */
import { query } from "./db";
import { TtlCache } from "./ttlCache";

const FOUND_MS = 10 * 60_000;
const MISSING_MS = 60_000;
const slugCache = new TtlCache<boolean>(1000);

/** Is `slug` one of the everyday items (consumer_items)? */
export async function goodsSlugExists(slug: string): Promise<boolean> {
  const hit = slugCache.get(slug);
  if (hit !== undefined) return hit;
  const rows = await query<{ ok: boolean }>(`SELECT EXISTS (SELECT 1 FROM consumer_items WHERE slug = $1) AS ok`, [slug]);
  const ok = rows[0]?.ok === true;
  slugCache.set(slug, ok, ok ? FOUND_MS : MISSING_MS);
  return ok;
}
