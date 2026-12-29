/**
 * Real HTTP 404s for unknown everyday items.
 *
 * The goods pages read the database inside <Suspense>, so by the time they find out that /goods/nope doesn't
 * exist, the 200 status has already been sent with the page shell (a "soft 404"). This proxy runs before
 * rendering, checks (cached, see lib/goodsLookup.ts) and answers /goods/<unknown slug> with the 404 page and
 * status 404. Everything else is untouched (unknown top-level paths are plain 404s: there's no catch-all route).
 * If the database can't be reached the request passes through untouched (never a false 404).
 */
import { type NextRequest, NextResponse } from "next/server";
import { goodsSlugExists } from "@/lib/goodsLookup";
import { checkGoodsPath } from "@/lib/routeCheck";

// Two segments and no such route: Next answers with app/not-found.tsx and a real 404 status.
const NOT_FOUND_PATH = "/_/missing";

export async function proxy(request: NextRequest) {
  const parts = request.nextUrl.pathname.split("/").filter(Boolean);
  try {
    if (parts.length === 2 && parts[0] === "goods" && (await checkGoodsPath(parts[1], goodsSlugExists)) !== "ok") {
      const url = request.nextUrl.clone();
      url.pathname = NOT_FOUND_PATH;
      url.search = "";
      return NextResponse.rewrite(url);
    }
  } catch {
    // database unreachable: let the page show its own error state
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/goods/:slug"],
};
