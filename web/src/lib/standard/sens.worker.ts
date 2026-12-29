/**
 * Web worker for the sensitivity analysis (/standard/analysis). The page
 * starts a small pool of these (components/useSensPool.ts) and spreads the
 * grid cells, tipping points and goal searches over them. Messages:
 *   in:  { type: "init", closes }                BTC daily closes, once
 *        { type: "task", id, task }              a SensTask (sensitivity.ts)
 *   out: { type: "done", id, result, ms }        or { type: "error", id, message }
 * Projected price paths are cached here between tasks (they're the same for
 * every cell of a grid).
 */
import { createPriceLookup, type PriceLookup } from "./prices";
import { type PriceCache, runSensTask, type SensTask } from "./sensitivity";
import type { DailyClose } from "./types";

let history: PriceLookup | null = null;
const cache: PriceCache = new Map();

type In = { type: "init"; closes: DailyClose[] } | { type: "task"; id: number; task: SensTask };

self.onmessage = (e: MessageEvent<In>) => {
  const msg = e.data;
  if (msg.type === "init") {
    history = createPriceLookup(msg.closes);
    cache.clear();
    return;
  }
  const start = performance.now();
  try {
    if (!history) throw new Error("No prices yet");
    const result = runSensTask(msg.task, history, cache);
    self.postMessage({ type: "done", id: msg.id, result, ms: performance.now() - start });
  } catch (err) {
    self.postMessage({ type: "error", id: msg.id, message: err instanceof Error ? err.message : String(err) });
  }
};
