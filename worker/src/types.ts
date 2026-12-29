/** One OHLCV candle ("bar"), always in USD. */
export interface Bar {
  ticker: string;
  /** Start of the candle (UTC). */
  ts: Date;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

/** We store two timeframes, each in its own table (see db/init.sql). */
export type Timeframe = "1m" | "1d";

export const TABLE: Record<Timeframe, string> = {
  "1m": "bars_1m",
  "1d": "bars_1d",
};
