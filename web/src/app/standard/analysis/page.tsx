/**
 * /standard/analysis: sensitivity analysis for the Bitcoin Standard. How the
 * outcome depends on income, saving rate and switch date, where the tipping
 * point into debt is, and what income a goal takes. Rendered by the layout
 * (StandardViews.tsx, StandardAnalysis.tsx) with the same inputs as the other
 * views; every simulation runs in the browser, in web workers
 * (components/useSensPool.ts, lib/standard/sensitivity.ts).
 */
import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

export const metadata: Metadata = pageMeta({
  title: "Bitcoin Standard: sensitivity & goals",
  description: "How much does income, saving rate or switch date change a Bitcoin Standard? Tipping points, entry points and a goal solver.",
  path: "/standard/analysis",
});

export default function StandardAnalysisPage() {
  return null;
}
