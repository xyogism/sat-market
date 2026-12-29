/**
 * Esplora's JSON shapes and the paging over an address's transactions, independent of HOW the request is
 * made (pure, no server-only imports): the server's rate-limited client (esplora.ts) and the browser's
 * direct client for "query from my browser" wallets (browserApi.ts) share it.
 */
import type { AddressStats, ChainTx } from "./types";

export interface EsploraStats {
  funded_txo_count: number;
  funded_txo_sum: number;
  spent_txo_count: number;
  spent_txo_sum: number;
  tx_count: number;
}
export interface EsploraAddress {
  chain_stats: EsploraStats;
  mempool_stats: EsploraStats;
}
export interface EsploraTx {
  txid: string;
  fee?: number;
  status?: { confirmed?: boolean; block_height?: number; block_time?: number };
  vin: { txid?: string; vout?: number; is_coinbase?: boolean; prevout?: { scriptpubkey_address?: string; value?: number } | null }[];
  vout: { scriptpubkey_address?: string; value?: number }[];
}

export function toStats(a: EsploraAddress): AddressStats {
  return {
    txCount: a.chain_stats.tx_count,
    funded: a.chain_stats.funded_txo_sum,
    spent: a.chain_stats.spent_txo_sum,
    mempoolTxCount: a.mempool_stats.tx_count,
    mempoolFunded: a.mempool_stats.funded_txo_sum,
    mempoolSpent: a.mempool_stats.spent_txo_sum,
  };
}

/** Esplora's full transaction -> the compact ChainTx (addresses and values only). */
export function toChainTx(t: EsploraTx): ChainTx {
  const confirmed = !!t.status?.confirmed;
  const coinbase = t.vin.some((v) => v.is_coinbase);
  const tx: ChainTx = {
    txid: t.txid,
    time: confirmed ? (t.status?.block_time ?? null) : null,
    height: confirmed ? (t.status?.block_height ?? null) : null,
    fee: t.fee ?? 0,
    vin: t.vin.map((v) => [v.prevout?.scriptpubkey_address ?? null, v.prevout?.value ?? 0]),
    vout: t.vout.map((o) => [o.scriptpubkey_address ?? null, o.value ?? 0]),
  };
  const prev = t.vin.map((v) => (!v.is_coinbase && typeof v.txid === "string" && /^[0-9a-f]{64}$/.test(v.txid) && Number.isSafeInteger(v.vout) ? `${v.txid}:${v.vout}` : null));
  if (prev.some((p) => p !== null)) tx.prev = prev;
  if (coinbase) tx.coinbase = true;
  return tx;
}


/** A GET of an Esplora path (JSON, with its own caching and error handling). */
export type EsploraGetter = <T>(path: string, ttlMs: number) => Promise<T>;

export async function addressStatsVia(get: EsploraGetter, address: string): Promise<AddressStats> {
  return toStats(await get<EsploraAddress>(`/address/${address}`, 60_000));
}

/**
 * The newest `max` transactions of an address (mempool first, then confirmed, newest first). The first
 * page is /txs (mempool.space fills it to 50, Blockstream's Esplora gives 25 confirmed); after that
 * Esplora's /txs/chain/:last_txid pages (25 each) until we have every confirmed transaction the stats
 * count, or `max`. `complete` = all of them fetched.
 */
export async function addressTxsVia(get: EsploraGetter, address: string, max: number): Promise<{ txs: ChainTx[]; complete: boolean; stats: AddressStats }> {
  const stats = await addressStatsVia(get, address);
  const first = await get<EsploraTx[]>(`/address/${address}/txs`, 60_000);
  const txs = first.map(toChainTx);
  let confirmed = first.filter((t) => t.status?.confirmed);
  let confirmedCount = confirmed.length;
  while (confirmedCount < stats.txCount && txs.length < max && confirmed.length > 0) {
    const last = confirmed[confirmed.length - 1].txid;
    // Pages after a confirmed txid only change on a reorg: cache them longer.
    const page = await get<EsploraTx[]>(`/address/${address}/txs/chain/${last}`, 30 * 60_000);
    if (page.length === 0) break;
    txs.push(...page.map(toChainTx));
    confirmed = page;
    confirmedCount += page.length;
  }
  return { txs: txs.slice(0, max), complete: confirmedCount >= stats.txCount && txs.length <= max, stats };
}
