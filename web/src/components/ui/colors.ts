/**
 * One palette for places and flows, shared by the NECTA map and the Flows view: a bank is the same blue everywhere,
 * money from outside the same green, an unknown other side the same rose, missing data the same yellow.
 */
export const PLACE_COLORS = {
  bank: "#60a5fa",
  card: "#ef4444",
  loan: "#f87171",
  brokerage: "#38bdf8",
  exchange: "#a78bfa",
  wallet: "#f7931a",
} as const;

export const FLOW_COLORS = {
  source: "#22c55e",
  sink: "#9ca3af",
  /** The other side of a transfer wasn't found, or not sorted yet. */
  unknown: "#f43f5e",
  /** Money that passed through an app (Venmo, Cash App, PayPal). */
  intermediary: "#2dd4bf",
  /** A matched move between the user's own places. */
  move: "#2dd4bf",
  small: "#6b7280",
  /** No data for a period (coverage gap): drawn hatched in this colour. */
  noData: "#fbbf24",
} as const;
