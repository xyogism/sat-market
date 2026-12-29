/**
 * Number formatting helpers. Safe to use in both server and client components.
 *
 *   formatSats(1234567.4)  -> "1,234,567 sats"
 *   formatBtc(1234567)     -> "₿0.01234567"
 *   formatUsd(337.09)      -> "$337.09"
 *   formatUsdWhole(-5000.4) -> "-$5,000"
 *   formatBtcAmount(1.5, 4) -> "₿1.5000"
 *   formatPct(0.0123)      -> "+1.23%"
 *   formatShares(2.96648)  -> "2.966"
 *   formatDate(iso)        -> "Oct 7, 2021"
 */
export const SATS_PER_BTC = 100_000_000;

const intFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const smallFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

/** Sats as a plain number string, e.g. "1,234,567" (2 decimals below 100 sats). */
export function formatSatsNumber(sats: number): string {
  return Math.abs(sats) < 100 ? smallFmt.format(sats) : intFmt.format(sats);
}

export function formatSats(sats: number): string {
  return `${formatSatsNumber(sats)} sats`;
}

export function formatBtc(sats: number): string {
  return `₿${(sats / SATS_PER_BTC).toFixed(8)}`;
}

export function formatUsd(usd: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: usd >= 1000 ? 0 : 2,
  }).format(usd);
}

/** Whole dollars, e.g. "$1,234,567" or "-$5,000": for big totals where cents are noise. */
export function formatUsdWhole(usd: number): string {
  // `|| 0` turns -0 (e.g. Math.round(-0.3)) into 0, so we never show "-$0".
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(
    Math.round(usd) || 0,
  );
}

/** An amount of bitcoin with a fixed number of decimals, e.g. "₿1.5000" or "₿12,345.00000000". */
export function formatBtcAmount(btc: number, decimals = 8): string {
  const fmt = new Intl.NumberFormat("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  const text = fmt.format(btc);
  return text.startsWith("-") ? `-₿${text.slice(1)}` : `₿${text}`;
}

/** `fraction` is a ratio: 0.05 means +5%. */
export function formatPct(fraction: number): string {
  const sign = fraction > 0 ? "+" : "";
  return `${sign}${(fraction * 100).toFixed(2)}%`;
}

/** A number of shares, up to 3 decimals, e.g. "2.966" or "1,250". */
export function formatShares(shares: number): string {
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 }).format(shares);
}

/** A calendar date in UTC, e.g. "Oct 7, 2021" (daily bars are stamped at midnight UTC). */
export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { timeZone: "UTC", dateStyle: "medium" });
}

/** e.g. "Oct 7, 2026, 19:22 UTC" */
export function formatTime(iso: string): string {
  return (
    new Date(iso).toLocaleString("en-US", {
      timeZone: "UTC",
      dateStyle: "medium",
      timeStyle: "short",
      hourCycle: "h23",
    }) + " UTC"
  );
}

const compactUsd = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

/** Short dollars for charts and tight tables, e.g. "$437.3K", "-$18.7K", "$950". */
export function formatUsdCompact(usd: number): string {
  const v = Math.round(usd) || 0;
  return `${v < 0 ? "-" : ""}$${compactUsd.format(Math.abs(v))}`;
}

/** Short sats, e.g. "12.3M sats". */
export function formatSatsCompact(sats: number): string {
  const v = Math.round(sats) || 0;
  return `${v < 0 ? "-" : ""}${compactUsd.format(Math.abs(v))} sats`;
}
