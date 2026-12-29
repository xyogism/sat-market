/**
 * /standard/projections: the Projections view of the Bitcoin Standard
 * calculator. The projection lab (assumed BTC prices, scenarios, the 4-year
 * cycle, stress tests, saved scenarios), the net worth chart through the
 * projection and the years ahead. Rendered by the layout (StandardViews.tsx)
 * with the same inputs as History; this page only names it.
 */
import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = pageMeta({
  title: "Bitcoin Standard: projections",
  description: "Project a Bitcoin Standard into the future: BTC price scenarios, the 4-year cycle, stress tests and saved scenarios.",
  path: "/standard/projections",
});

export default function StandardProjectionsPage() {
  return null;
}
