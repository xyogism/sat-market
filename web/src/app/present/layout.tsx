import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

// OpenGraph + canonical for /present (title and description repeat page.tsx's, so the tags match).
export const metadata: Metadata = pageMeta({
  title: "Lecture mode: living on a bitcoin standard",
  description: "A slide-by-slide walkthrough of sats, everyday prices, stocks in sats and the Bitcoin Standard calculator, with live numbers.",
  path: "/present",
});

export default function PresentLayout({ children }: { children: React.ReactNode }) {
  return children;
}
