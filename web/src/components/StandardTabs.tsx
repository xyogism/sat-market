"use client";

/**
 * The Bitcoin Standard area's views, as tabs (real links: each view has its
 * own URL). The calculator's inputs are shared (StandardProvider), so switching keeps them.
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

// `hint` is the tooltip; `short` the line under the label (the tabs have to fit one row; it scrolls sideways on phones).
export const STANDARD_VIEWS = [
  { href: "/standard", label: "History", hint: "Real prices, switch date to today", short: "Real prices to today" },
  { href: "/standard/projections", label: "Projections", hint: "Assumed prices, scenarios, stress tests", short: "Scenarios, stress tests" },
  { href: "/standard/analysis", label: "Sensitivity", hint: "Heatmap, tipping points, entry points, savings goal solver", short: "Heatmap, tipping points" },
  { href: "/standard/flows", label: "NECTA Map", hint: "Paste a bitcoin address: balance over time and transactions, watch-only, nothing stored", short: "Look up an address" },
] as const;

export function StandardTabs() {
  const path = usePathname();
  const nav = useRef<HTMLElement>(null);
  // The row scrolls sideways when it doesn't fit: bring the current tab into view (the last tabs were cut off).
  useEffect(() => {
    const box = nav.current;
    const cur = box?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!box || !cur) return;
    const left = cur.offsetLeft - (box.clientWidth - cur.offsetWidth) / 2;
    box.scrollLeft = Math.max(0, left);
  }, [path]);
  return (
    <nav ref={nav} aria-label="Bitcoin Standard views" className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <ul className="flex min-w-max gap-1 border-b border-line">
        {STANDARD_VIEWS.map((v) => {
          const active = path === v.href;
          return (
            <li key={v.href}>
              <Link
                href={v.href}
                aria-current={active ? "page" : undefined}
                title={v.hint}
                className={`-mb-px flex flex-col border-b-2 px-3 py-2 sm:px-4 ${active ? "border-btc text-white" : "border-transparent text-muted hover:text-white"}`}
              >
                <span className="text-sm font-semibold">{v.label}</span>
                <span className="hidden text-[11px] font-normal text-muted md:block">{v.short}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
