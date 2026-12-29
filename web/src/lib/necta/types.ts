/**
 * Shared types of the NECTA Map (Network Energy Currents of Transactional
 * Attention): watch-only wallets, exchange accounts, chain data and labels.
 * Amounts are integer satoshis unless a name says otherwise.
 */
import type { ScriptType } from "./derive";

/** A watch-only wallet as the user entered it (kept in memory in the browser only, never stored). */
export interface WatchWallet {
  id: string;
  name: string;
  /** Addresses, xpubs and/or descriptors, one per line. */
  input: string;
  /** Unused addresses in a row before an HD branch counts as finished. */
  gapLimit: number;
  /** For plain xpubs (no implied script type): what the auto-detection found, per key. */
  resolvedScripts?: Record<string, ScriptType>;
  addedAt: string;
}

/** Address stats from Esplora's /address/:a (confirmed + mempool). */
export interface AddressStats {
  txCount: number;
  funded: number;
  spent: number;
  mempoolTxCount: number;
  mempoolFunded: number;
  mempoolSpent: number;
}

/** A transaction, trimmed to what the flow map needs: [address|null, sats] per input and output. */
export interface ChainTx {
  txid: string;
  /** Block time (unix seconds), null while unconfirmed. */
  time: number | null;
  height: number | null;
  fee: number;
  vin: [string | null, number][];
  vout: [string | null, number][];
  coinbase?: boolean;
  /**
   * The output each input spends, "txid:vout" (null for a coinbase input), in
   * vin order. Recorded by scans since the wealth map (lib/wealth/trace.ts
   * follows real UTXOs with it); older cached transactions don't have it.
   */
  prev?: (string | null)[];
}

/** One scanned address of a wallet. */
export interface ScannedAddress {
  address: string;
  /** "receive", "change", "/0/*", or "address" for a plain address. */
  branch: string;
  index: number | null;
  stats: AddressStats;
  /** Fewer transactions were fetched than the address has (only the newest). */
  truncated: boolean;
}

export interface WalletScan {
  walletId: string;
  addresses: ScannedAddress[];
  /** Confirmed + unconfirmed balance, sats. */
  balance: number;
  txids: string[];
  truncated: boolean;
  scannedAt: string;
  errors: string[];
}

/** What a move on an exchange was. */
export type ExchangeEntryKind = "buy" | "sell" | "deposit" | "withdrawal" | "reward" | "fee" | "transfer" | "other" | "fiat-deposit" | "fiat-withdrawal" | "fiat-receive";

/**
 * Dollar-only movements on an exchange account (no bitcoin changes hands, sats = 0, `usd` = the amount, positive):
 * dollars deposited from / withdrawn to a bank, and dollars received (a paid invoice). They show in the Timeline and
 * match bank rows, but the bitcoin-denominated views (NECTA flows, wealth trace) leave them out.
 */
export const FIAT_KINDS: readonly ExchangeEntryKind[] = ["fiat-deposit", "fiat-withdrawal", "fiat-receive"];
export const isFiatKind = (k: string): boolean => (FIAT_KINDS as readonly string[]).includes(k);

/** One BTC movement on an exchange account, normalized from an API or a CSV export. */
export interface ExchangeEntry {
  id: string;
  /** Unix seconds (UTC). */
  time: number;
  kind: ExchangeEntryKind;
  /** Signed change of the account's BTC balance, fees included. */
  sats: number;
  /** The BTC fee part of `sats` (>= 0). */
  feeSats: number;
  /** Fiat (USD) value the exchange reported, positive, for buys and sells. Null if not USD or unknown. */
  usd: number | null;
  txid?: string;
  note?: string;
  /** The time is when we first saw the record, not when it happened (Strike's deposits list carries no date). */
  timeApprox?: boolean;
  /** The account's BTC balance (sats) right after this row, when the export says (Gemini's "BTC Balance" column). */
  balanceAfter?: number;
}

export type ExchangeSource = "kraken-api" | "coinbase-api" | "binance-api" | "gemini-api" | "bitstamp-api" | "strike-api" | "kraken-csv" | "coinbase-csv" | "strike-csv" | "river-csv" | "cashapp-csv" | "cryptocom-csv" | "gemini-csv" | "binance-csv" | "bitstamp-csv" | "swan-csv" | "bitcoincore-csv" | "sparrow-csv" | "electrum-csv" | "generic-csv" | "fold-csv" | "fold-pdf" | "koinly-csv" | "cashapp-pdf" | "polymarket-api" | "polymarket-csv" | "btcpay-api" | "btcpay-csv";

/**
 * One movement of any asset other than bitcoin (and other than the dollar-only kinds) on an exchange account: a
 * coin, a token, or a cash leg of a trade (USD received for a sold coin). `amount` is exact (a decimal string,
 * signed: + in, − out); bitcoin stays in ExchangeEntry (sats) so every bitcoin view is unchanged.
 */
export interface AssetLeg {
  id: string;
  time: number;
  kind: ExchangeEntryKind;
  /** Registry key (lib/assets/registry.ts): "ETH", "USD", "bsc:0x…" for a token with a known contract. */
  asset: string;
  symbol: string;
  name?: string | null;
  chain?: string | null;
  contract?: string | null;
  amount: string;
  decimals: number | null;
  /** The fee as its own field (in fee_asset), not netted into amount. */
  fee?: string | null;
  feeAsset?: string | null;
  /** USD value the source reported at the time (cost basis for an acquisition), positive; null when it gives none. */
  usd: number | null;
  /** On-chain hash of a deposit / withdrawal (normalized for its chain). */
  txid?: string;
  note?: string;
  /** The legs of one trade / swap share this (the bitcoin side's ExchangeEntry id when bitcoin is a leg). */
  group?: string;
  income?: "staking" | "interest" | "reward" | "airdrop" | "cashback" | "referral" | "mining" | "rebate" | "other";
  /** A move inside the account (into Earn, a lockup, the exchange's other wallet): stored, changes no holding. */
  internal?: boolean;
  /** The source's own kind name ("crypto_viban_exchange"). */
  sourceKind?: string;
  /** The source's kind was not recognized: stored and flagged, not interpreted. */
  unknownKind?: string;
  /** The source printed no quantity (a Fold card statement's "Bitcoin Sale $25.00"): amount is "0" here, NULL in the database, and it counts in no holding. */
  quantityUnknown?: boolean;
}

export interface ExchangeAccount {
  id: string;
  name: string;
  source: ExchangeSource;
  entries: ExchangeEntry[];
  /** Every non-bitcoin movement (coins, tokens, cash legs of trades). Optional: older clients send none. */
  assets?: AssetLeg[];
  /** The account's BTC balance today if the source reported it (Kraken's ledger does); else the entries' sum. */
  balanceSats: number | null;
  importedAt: string;
}

/** Labels the user can put on a movement (stored locally). */
export type LabelId = "income" | "buy" | "sell" | "spending" | "gift" | "transfer" | "reward" | "loan" | "other";

export const LABELS: { id: LabelId; label: string; hint: string }[] = [
  { id: "income", label: "Income", hint: "Salary, business revenue, payment received" },
  { id: "buy", label: "Exchange buy", hint: "Bought with dollars" },
  { id: "sell", label: "Exchange sell", hint: "Sold for dollars" },
  { id: "spending", label: "Spending", hint: "Paid for something" },
  { id: "gift", label: "Gift", hint: "Given or received as a gift" },
  { id: "transfer", label: "Transfer (own)", hint: "Between your own accounts: not income, not spending" },
  { id: "reward", label: "Reward / mining", hint: "Interest, rewards, mining payouts" },
  { id: "loan", label: "Loan", hint: "Borrowed, lent or repaid" },
  { id: "other", label: "Other", hint: "Anything else" },
];
export const LABEL_IDS = LABELS.map((l) => l.id);
