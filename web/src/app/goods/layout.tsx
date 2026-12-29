import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

// Description + OpenGraph shared by /goods (no canonical here: item and lecture pages inherit this and set their own).
// The title itself comes from each page (so the site's title template applies to it).
export const metadata: Metadata = pageMeta({
  title: "Everyday prices in sats",
  description:
    "What rent, groceries, college, a home, fuel and subscriptions cost in the U.S. since 2015, measured in bitcoin (sats) and in dollars side by side, with sources for every number.",
});
delete metadata.title;

export default function GoodsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
