import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import Link from "next/link";
import { ChartLogoDedupe } from "@/components/ChartLogoDedupe";
import { DEFAULT_SITE_URL, SITE_DESCRIPTION, SITE_TITLE } from "@/lib/seo";
import "./globals.css";

// Self-hosted Geist (app/fonts/README.md): no request to Google Fonts at build or run time.
const geistSans = localFont({ src: "./fonts/Geist-latin.woff2", variable: "--font-geist-sans", weight: "100 900", display: "swap" });
const geistMono = localFont({ src: "./fonts/GeistMono-latin.woff2", variable: "--font-geist-mono", weight: "100 900", display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.SITE_URL ?? DEFAULT_SITE_URL),
  title: { default: SITE_TITLE, template: "%s · Sat Market" },
  description: SITE_DESCRIPTION,
  openGraph: {
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    siteName: "Sat Market",
    type: "website",
    locale: "en_US",
  },
  twitter: { card: "summary", title: SITE_TITLE, description: SITE_DESCRIPTION },
};

export const viewport: Viewport = { themeColor: "#0b0b0f" };

const NAV_LINK = "rounded-md px-2 py-1.5 text-muted hover:text-white sm:px-3";

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col font-sans">
        <header className="border-b border-line">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-4">
            <Link href="/" className="flex min-w-0 items-center gap-2 tracking-tight" aria-label="Sat Market: Pricing Life on a Bitcoin Standard">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-btc font-bold text-black">₿</span>
              <span className="flex min-w-0 flex-col leading-tight">
                <span className="text-lg font-semibold">Sat Market</span>
                <span className="hidden truncate text-xs text-muted sm:block">Pricing Life on a Bitcoin Standard</span>
              </span>
            </Link>
            <nav className="flex items-center gap-1 text-sm" aria-label="Main">
              <Link href="/goods" className={NAV_LINK}>
                Everyday prices
              </Link>
              <Link href="/goods/lecture" className={`hidden md:block ${NAV_LINK}`}>
                Lecture
              </Link>
              <Link href="/standard/flows" className={`hidden md:block ${NAV_LINK}`}>
                NECTA Map
              </Link>
              <Link
                href="/standard"
                className="rounded-md border border-btc/60 px-3 py-1.5 font-medium text-btc transition hover:bg-btc hover:text-black"
              >
                Bitcoin Standard
              </Link>
              {/* Reserved for a future sign-in button (the site is fully public for now; no accounts). */}
              <div data-slot="account" className="contents" />
            </nav>
          </div>
        </header>

        <ChartLogoDedupe />
        <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">{children}</main>

        <footer className="border-t border-line">
          <div className="mx-auto flex max-w-5xl flex-col gap-1 px-4 py-6 text-xs text-muted">
            <p>
              BTC/USD via Coinbase. Not financial advice. Nothing you type in the calculator or the NECTA Map leaves your browser for our server.{" "}
              <Link href="/present" className="underline decoration-line underline-offset-4 hover:text-white">
                Lecture mode
              </Link>
            </p>
            <p>
              Consumer price data: U.S. Bureau of Labor Statistics, FRED (St. Louis Fed), The Economist, World Bank,
              USDA. Subscription prices: researched list prices. Sources on each item&apos;s page.
            </p>
          </div>
        </footer>
      </body>
    </html>
  );
}
