"use client";

/**
 * "Since [Jul ▾] [2015 ▾]": the month the everyday-price comparisons start
 * from (lib/startDate.ts). Compact: two small selects. The choice goes into
 * the address bar (`?from=YYYY-MM`, shareable) and into a cookie + localStorage,
 * so the server renders every page with it and /goods and /present stay in
 * sync. A `?from=` in a shared link wins over the cookie while it's there.
 */
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useTransition } from "react";
import { fromBounds, type FromBounds, monthsInYear, parseFrom, START_COOKIE, START_STORAGE_KEY, yearsIn, DEFAULT_FROM } from "@/lib/startDate";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function remember(ym: string) {
  document.cookie = `${START_COOKIE}=${encodeURIComponent(ym)}; path=/; max-age=${60 * 60 * 24 * 400}; samesite=lax`;
  try {
    localStorage.setItem(START_STORAGE_KEY, ym);
  } catch {
    // private mode: the cookie still works
  }
}

const readCookie = () => document.cookie.match(new RegExp(`(?:^|; )${START_COOKIE}=([^;]*)`))?.[1] ?? null;

export function StartDatePicker({
  current,
  bounds,
  label = "Since",
  className = "",
}: {
  /** The month the server rendered with, "YYYY-MM". */
  current: string;
  bounds: FromBounds;
  label?: string;
  className?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const fromUrl = params.has("from");
  const year = Number(current.slice(0, 4));
  const month = Number(current.slice(5, 7));

  // Cookie gone but localStorage still has the choice: bring it back (once, then refresh).
  useEffect(() => {
    if (fromUrl || readCookie() !== null) return;
    try {
      const stored = localStorage.getItem(START_STORAGE_KEY);
      if (stored && parseFrom(stored, fromBounds(new Date())) === stored && stored !== current && stored !== DEFAULT_FROM) {
        remember(stored);
        startTransition(() => router.refresh());
      }
    } catch {
      // no storage
    }
  }, [fromUrl, current, router]);

  function choose(y: number, m: number) {
    const months = monthsInYear(y, bounds);
    const ym = parseFrom(`${y}-${String(Math.min(Math.max(m, months[0] ?? 1), months[months.length - 1] ?? 12)).padStart(2, "0")}`, bounds);
    remember(ym);
    const next = new URLSearchParams(params.toString());
    next.set("from", ym);
    startTransition(() => {
      router.replace(`${pathname}?${next}${window.location.hash}`, { scroll: false });
    });
  }

  const sel =
    "rounded-md border border-line bg-card px-1.5 py-0.5 text-sm text-white focus:border-btc focus:outline-none disabled:opacity-60";
  return (
    <div className={`flex items-center gap-1.5 text-sm ${className}`} role="group" aria-label="Start month for then-vs-now comparisons">
      <span className="text-muted">{label}</span>
      <select
        className={sel}
        value={month}
        disabled={pending}
        onChange={(e) => choose(year, Number(e.target.value))}
        aria-label="Start month"
      >
        {monthsInYear(year, bounds).map((m) => (
          <option key={m} value={m}>
            {MONTHS[m - 1]}
          </option>
        ))}
      </select>
      <select className={sel} value={year} disabled={pending} onChange={(e) => choose(Number(e.target.value), month)} aria-label="Start year">
        {yearsIn(bounds).map((y) => (
          <option key={y} value={y}>
            {y}
          </option>
        ))}
      </select>
    </div>
  );
}
