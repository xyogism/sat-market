"use client";

/**
 * The slide deck's shell for /present: full-screen sections you move through
 * with the arrow keys, swipes or the buttons, a progress bar and "3 / 8"
 * counter, and a fullscreen toggle. The slides themselves are server-rendered
 * HTML (they're passed in as children), so the first paint is complete and
 * nothing here changes their size: this component only scrolls to a slide
 * and tracks which one is on screen. Without JavaScript the deck is a plain
 * snap-scrolling page.
 */
import Link from "next/link";
import { StartDatePicker } from "@/components/StartDatePicker";
import type { FromBounds } from "@/lib/startDate";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

export interface DeckSlide {
  id: string;
  title: string;
  node: ReactNode;
}

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function Deck({ slides, from, bounds }: { slides: DeckSlide[]; /** The chosen start month, "YYYY-MM". */ from: string; bounds: FromBounds }) {
  const scroller = useRef<HTMLDivElement>(null);
  const refs = useRef<(HTMLElement | null)[]>([]);
  const [index, setIndex] = useState(0);
  const [full, setFull] = useState(false);
  const count = slides.length;

  /** Remember the slide on screen (and in the address bar, so a reload or shared link lands on it). */
  const show = useCallback((i: number) => {
    setIndex(i);
    window.history.replaceState(null, "", `#${i + 1}`);
  }, []);

  const go = useCallback(
    (to: number, instant = false) => {
      const i = Math.min(Math.max(to, 0), count - 1);
      refs.current[i]?.scrollIntoView({ behavior: instant || reducedMotion() ? "auto" : "smooth", block: "start" });
      show(i);
    },
    [count, show],
  );

  // Which slide is on screen (also follows native scrolling and swipes).
  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting && e.intersectionRatio > 0.55) {
            const i = refs.current.indexOf(e.target as HTMLElement);
            if (i >= 0) show(i);
          }
        }
      },
      { root, threshold: [0.55, 0.9] },
    );
    for (const el of refs.current) if (el) io.observe(el);
    return () => io.disconnect();
  }, [count, show]);

  // #3 in the address = slide 3: jump there on load (the observer then reports it).
  useEffect(() => {
    const n = Number.parseInt(window.location.hash.slice(1), 10);
    if (Number.isFinite(n) && n >= 1 && n <= count) refs.current[n - 1]?.scrollIntoView({ behavior: "auto", block: "start" });
  }, [count]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      const k = e.key;
      if (["ArrowRight", "ArrowDown", "PageDown", " ", "Enter", "n"].includes(k)) go(index + 1);
      else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace", "p"].includes(k)) go(index - 1);
      else if (k === "Home") go(0);
      else if (k === "End") go(count - 1);
      else if (k === "f" || k === "F") toggleFull();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // Horizontal swipe (vertical swipes already scroll and snap natively).
  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    let x = 0;
    let y = 0;
    const start = (e: TouchEvent) => {
      x = e.touches[0].clientX;
      y = e.touches[0].clientY;
    };
    const end = (e: TouchEvent) => {
      const dx = e.changedTouches[0].clientX - x;
      const dy = e.changedTouches[0].clientY - y;
      if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) go(index + (dx < 0 ? 1 : -1));
    };
    root.addEventListener("touchstart", start, { passive: true });
    root.addEventListener("touchend", end, { passive: true });
    return () => {
      root.removeEventListener("touchstart", start);
      root.removeEventListener("touchend", end);
    };
  }, [go, index]);

  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  function toggleFull() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => {});
  }

  const btn =
    "flex h-11 min-w-11 items-center justify-center rounded-full border border-line bg-card/90 px-3 text-lg text-white transition hover:border-btc hover:text-btc focus-visible:outline-2 focus-visible:outline-btc disabled:opacity-30 disabled:hover:border-line disabled:hover:text-white";

  return (
    <div className="fixed inset-0 z-50 bg-bg text-[#ededf0]" role="region" aria-roledescription="carousel" aria-label="Lecture slides">
      {/* progress */}
      <div className="absolute inset-x-0 top-0 z-10 h-1 bg-line" role="progressbar" aria-valuemin={1} aria-valuemax={count} aria-valuenow={index + 1} aria-label="Slide progress">
        <div className="h-full bg-btc transition-[width] duration-300" style={{ width: `${((index + 1) / count) * 100}%` }} />
      </div>
      <div className="absolute top-3 right-4 z-10 flex items-center gap-3 text-sm text-muted">
        <StartDatePicker current={from} bounds={bounds} label="From" className="text-xs [&_select]:py-0" />
        <span className="hidden sm:inline">{slides[index]?.title}</span>
        <span className="font-mono tabular-nums">
          {index + 1} / {count}
        </span>
      </div>
      <Link href="/" className="absolute top-3 left-4 z-10 flex items-center gap-2 text-sm text-muted hover:text-white" aria-label="Back to Sat Market">
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-btc text-xs font-bold text-black">₿</span>
        <span className="hidden sm:inline">Sat Market</span>
      </Link>

      <div ref={scroller} className="h-full snap-y snap-mandatory overflow-y-auto scroll-smooth motion-reduce:scroll-auto" tabIndex={-1}>
        {slides.map((s, i) => (
          <section
            key={s.id}
            id={s.id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            aria-roledescription="slide"
            aria-label={`${i + 1} of ${count}: ${s.title}`}
            className="flex min-h-dvh snap-start flex-col justify-center px-[5vw] pt-14 pb-24 sm:pb-20"
          >
            <div className="mx-auto w-full max-w-[1600px]">{s.node}</div>
          </section>
        ))}
      </div>

      {/* controls + the standing disclaimer */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex items-end justify-between gap-3 border-t border-line bg-bg/95 px-4 py-2 sm:border-0 sm:bg-gradient-to-t sm:from-bg sm:via-bg/80 sm:to-transparent sm:pt-8 sm:pb-3">
        <p className="pointer-events-auto max-w-[60%] text-[11px] leading-snug text-muted sm:max-w-none sm:text-xs">
          Not financial advice. Education only. Past performance doesn&apos;t predict the future.
        </p>
        <div className="pointer-events-auto flex items-center gap-2">
          <button type="button" className={btn} onClick={toggleFull} aria-label={full ? "Exit full screen" : "Full screen"} title="Full screen (F)">
            {full ? "⤡" : "⤢"}
          </button>
          <button type="button" className={btn} onClick={() => go(index - 1)} disabled={index === 0} aria-label="Previous slide">
            ←
          </button>
          <button type="button" className={btn} onClick={() => go(index + 1)} disabled={index === count - 1} aria-label="Next slide">
            →
          </button>
        </div>
      </div>
    </div>
  );
}
