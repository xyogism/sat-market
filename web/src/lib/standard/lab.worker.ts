/**
 * Web worker for the calculator: keeps the heavy recalculation (with "Best",
 * two full simulations per scenario, up to 5 scenarios) off the main thread
 * so sliders stay smooth. Messages:
 *   in:  { type: "init", closes }            BTC daily closes, once
 *        { type: "run", id, job }            a LabJob (see labRun.ts)
 *   out: { type: "result", id, result }      or { type: "error", id, message }
 * Only the newest job matters: the page ignores answers to older ids.
 */
import { computeLabJob, type LabJob } from "./labRun";
import { createPriceLookup, type PriceLookup } from "./prices";
import type { DailyClose } from "./types";

let prices: PriceLookup | null = null;

type In = { type: "init"; closes: DailyClose[] } | { type: "run"; id: number; job: LabJob };

self.onmessage = (e: MessageEvent<In>) => {
  const msg = e.data;
  if (msg.type === "init") {
    prices = createPriceLookup(msg.closes);
    return;
  }
  try {
    if (!prices) throw new Error("No prices yet");
    const result = computeLabJob(msg.job, prices);
    self.postMessage({ type: "result", id: msg.id, result });
  } catch (err) {
    self.postMessage({ type: "error", id: msg.id, message: err instanceof Error ? err.message : String(err) });
  }
};
