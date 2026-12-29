"use client";

/**
 * "Prices for: [U.S. average ▾]" on the everyday prices pages. The choice is
 * kept in a cookie (so the server renders local prices), in localStorage
 * (survives cookie clearing). It never leaves the browser except as that cookie.
 * A `?loc=` in the address bar (a shared link) wins while it's there.
 */
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useTransition } from "react";
import { LOCATION_COOKIE, LOCATION_STORAGE_KEY, type LocationGroup, US } from "@/lib/locationConst";

function readCookie(): string | null {
  const m = document.cookie.match(new RegExp(`(?:^|; )${LOCATION_COOKIE}=([^;]*)`));
  return m ? decodeURIComponent(m[1]) : null;
}

/** `id` if it's one of the picker's locations, else the U.S. average. */
const knownIn = (groups: LocationGroup[], id: string | null | undefined) => (id && groups.some((g) => g.options.some((o) => o.id === id)) ? id : US);

function remember(id: string) {
  document.cookie = `${LOCATION_COOKIE}=${encodeURIComponent(id)}; path=/; max-age=${60 * 60 * 24 * 400}; samesite=lax`;
  try {
    localStorage.setItem(LOCATION_STORAGE_KEY, id);
  } catch {
    // private mode: the cookie still works
  }
}

export function LocationPicker({ current, groups }: { current: string; groups: LocationGroup[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const fromUrl = params.has("loc");
  const [pending, startTransition] = useTransition();

  // First visit with this browser's cookie gone but localStorage still there: bring it back.
  useEffect(() => {
    if (fromUrl) return;
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(LOCATION_STORAGE_KEY);
    } catch {
      return;
    }
    if (readCookie() === null && stored && knownIn(groups, stored) !== US && knownIn(groups, stored) !== current) {
      remember(knownIn(groups, stored));
      startTransition(() => router.refresh());
    }
  }, [fromUrl, current, router, groups]);

  function choose(id: string) {
    remember(id);
    startTransition(() => {
      if (fromUrl) {
        const next = new URLSearchParams(params.toString());
        next.delete("loc");
        router.replace(next.size ? `${pathname}?${next}` : pathname, { scroll: false });
      }
      router.refresh();
    });
  }

  return (
    <label className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted">Prices for</span>
      <select
        value={current}
        onChange={(e) => choose(e.target.value)}
        disabled={pending}
        className="rounded-md border border-line bg-card px-2 py-1 text-white focus:border-btc focus:outline-none disabled:opacity-60"
        aria-label="Location for everyday prices"
      >
        {groups.map((g) =>
          g.label ? (
            <optgroup key={g.label} label={g.label}>
              {g.options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </optgroup>
          ) : (
            g.options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))
          ),
        )}
      </select>
      {pending && <span className="text-xs text-muted">updating…</span>}
    </label>
  );
}
