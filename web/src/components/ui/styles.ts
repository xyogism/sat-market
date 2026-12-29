/**
 * Shared class names, so every page's buttons, inputs, panels and chips look the same (Overview, Timeline, Flows,
 * NECTA map, /link, drop zone, coverage, platforms, finder, duplicates). Tailwind sees them here like anywhere else.
 */

/** A normal button (forms, page actions). */
export const btn = "rounded-md border border-line px-3 py-1.5 text-sm hover:border-btc disabled:opacity-60";
/** A small button (row actions, toolbars). */
export const btnSm = "whitespace-nowrap rounded-md border border-line px-2.5 py-1 text-xs hover:border-btc disabled:opacity-60";
/** A tiny button (inside dense lists). */
export const btnXs = "whitespace-nowrap rounded-md border border-line px-2 py-0.5 text-xs hover:border-btc disabled:opacity-60";
/** A small button that stands out (the one suggested action of a row). */
export const btnAccent = "whitespace-nowrap rounded-md border border-btc/70 px-2.5 py-1 text-xs text-btc hover:bg-btc/10 disabled:opacity-60";
/** The page's main action. */
export const btnPrimary = "rounded-md bg-btc px-3 py-1.5 text-sm font-medium text-black hover:bg-btc/90 disabled:opacity-60";

export const input = "w-full rounded-md border border-line bg-bg px-3 py-1.5 text-sm outline-none focus:border-btc";
export const inputSm = "rounded-md border border-line bg-bg px-2 py-1 text-sm outline-none focus:border-btc";

/** A bordered panel; `panelTight` for dense lists. */
export const panel = "rounded-lg border border-line p-4";
export const panelTight = "rounded-lg border border-line p-3";

/** Status chips. */
export const chip = "rounded px-1.5 py-0.5 text-[11px]";
export const chipWarn = `${chip} border border-yellow-500/60 text-yellow-300`;
export const chipMuted = `${chip} bg-line text-muted`;
export const chipGood = `${chip} bg-up/15 text-up`;
export const chipBad = `${chip} bg-down/15 text-down`;

/** A segmented control's buttons (bucket, unit…): `segment(active)`. */
export const segment = (active: boolean) => `px-2.5 py-1 text-xs ${active ? "bg-btc text-black" : "text-muted hover:text-white"}`;
export const segmentGroup = "inline-flex overflow-hidden rounded-md border border-line";
