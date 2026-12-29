/**
 * Decide, from the URL alone plus one cached lookup, how a request for a goods item should be answered
 * (see proxy.ts). Pure apart from the injected lookup, so it is unit-tested.
 */
import { normalizeSlug } from "./goods";

/** `ok`: render normally. `not-found`: the 404 page, HTTP 404. */
export type RouteVerdict = "ok" | "not-found";

export async function checkGoodsPath(segment: string, exists: (slug: string) => Promise<boolean>): Promise<RouteVerdict> {
  if (segment === "lecture") return "ok";
  let slug: string | null;
  try {
    slug = normalizeSlug(segment);
  } catch {
    slug = null; // malformed %-escape
  }
  if (!slug) return "not-found";
  return (await exists(slug)) ? "ok" : "not-found";
}
