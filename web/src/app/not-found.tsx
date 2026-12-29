import Link from "next/link";
import { pageMeta } from "@/lib/seo";

export const metadata = pageMeta({
  title: "Page not found",
  description: "This page doesn't exist on Sat Market.",
  noindex: true,
});

const LINK = "text-white underline underline-offset-4 hover:text-btc";

export default function NotFound() {
  return (
    <div className="flex flex-col items-start gap-4 pt-8">
      <h1 className="text-3xl font-semibold tracking-tight">Page not found</h1>
      <p className="max-w-xl text-muted">
        We couldn&apos;t find that page. Everyday prices live under{" "}
        <Link href="/goods" className={LINK}>
          /goods
        </Link>
        ; the calculator is at{" "}
        <Link href="/standard" className={LINK}>
          /standard
        </Link>
        .
      </p>
      <Link href="/" className="rounded-md border border-btc/60 px-3 py-1.5 text-sm font-medium text-btc hover:bg-btc hover:text-black">
        Back to Sat Market
      </Link>
    </div>
  );
}
