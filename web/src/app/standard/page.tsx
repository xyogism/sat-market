/**
 * /standard: the History view of the Bitcoin Standard calculator. Real BTC
 * prices only, from the switch date to today. The layout loads the data,
 * holds the inputs and renders the view (layout.tsx, StandardViews.tsx);
 * this page only names it.
 */
import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = pageMeta({
  title: "Bitcoin Standard calculator",
  description: "Find out what your net worth would be if you converted all of your income into Bitcoin.",
  path: "/standard",
});

export default function StandardHistoryPage() {
  return null;
}
