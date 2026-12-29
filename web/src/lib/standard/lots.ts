/**
 * Which BTC gets sold first? That choice decides the tax cost basis of every
 * sale, so it lives behind a small interface instead of being hard-coded in
 * the engine.
 *
 * The engine keeps open lots in acquisition order (oldest first) and, each
 * time it needs to sell, asks the selector "which lot next?".
 *
 *   FIFO (first in, first out): always the oldest lot (the IRS default).
 *   HIFO (highest in, first out): the lot with the highest cost per BTC,
 *        which keeps realized gains as low as possible. Using it for taxes
 *        needs specific identification records (which lot each sale used).
 *   LIFO (last in, first out): the newest lot.
 *
 * The calculator's "Best" option isn't a selector: it runs the engine with
 * FIFO and with HIFO and keeps whichever ends richer after tax (model.ts).
 *
 * Future work: "prefer long-term lots", specific ID picked by hand.
 */
import type { Day, Lot } from "./types";

export interface LotSelector {
  /** Shown in the UI and notes, e.g. "FIFO". */
  name: string;
  /**
   * Index (into `lots`) of the lot to sell from next. `lots` is never empty
   * and is sorted oldest first. Gets the sale's day and price, so methods
   * like HIFO or "prefer long-term lots" can be written later.
   */
  nextLot(lots: readonly Lot[], sale: { day: Day; btcUsd: number }): number;
}

/** First in, first out: always sell from the oldest lot. */
export const FIFO: LotSelector = {
  name: "FIFO",
  nextLot: () => 0,
};

/** Highest cost per BTC first; ties go to the oldest lot. */
export const HIFO: LotSelector = {
  name: "HIFO",
  nextLot(lots) {
    let best = 0;
    let bestCost = lots[0].costUsd / lots[0].btc;
    for (let i = 1; i < lots.length; i++) {
      const cost = lots[i].costUsd / lots[i].btc;
      if (cost > bestCost) {
        best = i;
        bestCost = cost;
      }
    }
    return best;
  },
};

/** Last in, first out: always sell from the newest lot. */
export const LIFO: LotSelector = {
  name: "LIFO",
  nextLot: (lots) => lots.length - 1,
};

export type LotMethodName = "fifo" | "hifo" | "lifo";

export const LOT_SELECTORS: Record<LotMethodName, LotSelector> = { fifo: FIFO, hifo: HIFO, lifo: LIFO };

/**
 * Tax-aware: sell the lot that adds the least tax per BTC sold at this price. Losses first (they lower the bill),
 * then long-term gains (lower rate) from the highest basis, and short-term gains last. The two rates are a
 * planning approximation (the exact tax is computed afterwards from the brackets), so it only orders the lots.
 */
export function taxAwareSelector(longRate = 0.15, shortRate = 0.32): LotSelector {
  return {
    name: "Tax-aware",
    nextLot(lots, { day, btcUsd }) {
      let best = 0;
      let bestTax = Infinity;
      for (let i = 0; i < lots.length; i++) {
        const gain = btcUsd - lots[i].costUsd / lots[i].btc;
        const rate = day - lots[i].acquiredDay > 365 ? longRate : shortRate;
        const tax = gain * (gain < 0 ? Math.min(longRate, rate) : rate);
        if (tax < bestTax - 1e-12) {
          best = i;
          bestTax = tax;
        }
      }
      return best;
    },
  };
}
