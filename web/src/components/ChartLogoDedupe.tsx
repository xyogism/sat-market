"use client";

/**
 * lightweight-charts (the chart library) puts a TradingView attribution link into every chart, with the
 * fixed DOM id "tv-attr-logo" (and an SVG <clipPath id="a">). Pages with several charts therefore had
 * duplicate ids. This gives each chart's copy unique ids, once, as the charts mount.
 *
 * The library styles the link through an `a#tv-attr-logo` rule, so before the id changes the resolved
 * styles are copied inline: the logo looks exactly the same and stays where the library put it.
 * Renders nothing. (One observer for every chart component, instead of patching each createChart call.)
 */
import { useEffect } from "react";

const COPIED = ["--fill", "--stroke", "position", "left", "bottom", "height", "width", "margin", "padding", "border", "z-index"];
let seq = 0;

/** Make every `a#tv-attr-logo` under `root` unique. Returns how many were renamed (exported for tests). */
export function dedupeAttributionLogos(root: ParentNode = document): number {
  const logos = root.querySelectorAll<HTMLAnchorElement>("a#tv-attr-logo");
  logos.forEach((a) => {
    const cs = getComputedStyle(a);
    for (const prop of COPIED) a.style.setProperty(prop, cs.getPropertyValue(prop));
    const n = seq++;
    a.id = `tv-attr-logo-${n}`;
    const clip = a.querySelector("clipPath[id]");
    const oldId = clip?.id;
    if (clip && oldId) {
      clip.id = `${oldId}-lwc${n}`;
      a.querySelectorAll(`[clip-path="url(#${oldId})"]`).forEach((el) => el.setAttribute("clip-path", `url(#${clip.id})`));
    }
  });
  return logos.length;
}

export function ChartLogoDedupe() {
  useEffect(() => {
    dedupeAttributionLogos();
    const observer = new MutationObserver(() => dedupeAttributionLogos());
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  return null;
}
