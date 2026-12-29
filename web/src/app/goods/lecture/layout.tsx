import type { Metadata } from "next";
import { pageMeta } from "@/lib/seo";

// The title itself comes from each page (so the site's title template applies to it).
export const metadata: Metadata = pageMeta({
  title: "Living on a bitcoin standard: 2015 vs today",
  description:
    "A slide-style comparison of everyday prices in 2015 and today, in dollars and in sats: what got cheaper and what got dearer when priced in bitcoin.",
  path: "/goods/lecture",
});
delete metadata.title;

export default function GoodsLectureLayout({ children }: { children: React.ReactNode }) {
  return children;
}
