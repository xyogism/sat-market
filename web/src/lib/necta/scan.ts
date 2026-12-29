/**
 * Scanning a watch-only wallet (browser side): which addresses are used,
 * their balances, their transactions. Pure orchestration over a ChainApi
 * (the /api/necta/* routes in the app, a fake chain in the tests).
 *
 * HD branches (receive, change) use a gap limit: addresses are derived in
 * batches of `gapLimit` and looked up until `gapLimit` unused addresses in a
 * row follow the last used one (BIP44's rule, default 20). Plain xpubs don't
 * say which script type they use, so the first gap-limit addresses of each
 * type (both branches) are checked and every used type is scanned (patch 54;
 * remembered in the wallet).
 */
import { branchLabel, deriveRange, parseWatchInput, type ScriptType, type WatchSource } from "./derive";
import type { AddressStats, ChainTx, ScannedAddress, WalletScan, WatchWallet } from "./types";

export interface ChainApi {
  stats(addresses: string[]): Promise<{ stats: Record<string, AddressStats>; errors: Record<string, string> }>;
  txs(address: string, max: number): Promise<{ txs: ChainTx[]; complete: boolean; stats?: AddressStats }>;
}

export interface ScanOptions {
  /** Newest transactions fetched per address (default 500). */
  maxTxsPerAddress?: number;
  /** Safety cap on addresses derived per branch (default 1,000). */
  maxAddressesPerBranch?: number;
  /** Addresses per stats request (the route takes up to 100). */
  batchSize?: number;
  onProgress?: (message: string) => void;
  signal?: AbortSignal;
}

export interface ScanResult {
  scan: WalletScan;
  txs: ChainTx[];
  /** Script types detected for plain xpubs (key -> type), to remember in the wallet. */
  resolvedScripts: Record<string, ScriptType>;
}

export const AUTO_ORDER: ScriptType[] = ["p2wpkh", "p2tr", "p2sh-p2wpkh", "p2pkh"];

/**
 * Patch 54: several script types per plain xpub, stored in the existing resolvedScripts map (no schema change):
 * `key` = the first type (what older code reads), `key#p2pkh` = each extra type, `key#checked` = detection ran on
 * every type (wallets detected before patch 54 lack it and are re-detected on their next scan).
 */
const CHECKED = "#checked";
export function resolvedEntries(key: string, scripts: readonly ScriptType[]): Record<string, ScriptType> {
  const out: Record<string, ScriptType> = { [key]: scripts[0], [`${key}${CHECKED}`]: scripts[0] };
  for (const t of scripts.slice(1)) out[`${key}#${t}`] = t;
  return out;
}
/** Every script type remembered for a plain xpub (the first one first); [] when none is remembered. */
export function scriptsFor(resolved: Record<string, ScriptType> | undefined, key: string): ScriptType[] {
  if (!resolved?.[key]) return [];
  return [resolved[key], ...AUTO_ORDER.filter((t) => t !== resolved[key] && resolved[`${key}#${t}`] === t)];
}
const used = (s: AddressStats | undefined) => !!s && s.txCount + s.mempoolTxCount > 0;
export const balanceOf = (s: AddressStats) => s.funded - s.spent + s.mempoolFunded - s.mempoolSpent;

async function statsBatched(api: ChainApi, addresses: string[], size: number, errors: string[], signal?: AbortSignal) {
  const out: Record<string, AddressStats> = {};
  for (let i = 0; i < addresses.length; i += size) {
    if (signal?.aborted) throw new DOMException("Scan cancelled", "AbortError");
    const r = await api.stats(addresses.slice(i, i + size));
    Object.assign(out, r.stats);
    const failed = Object.keys(r.errors);
    if (failed.length) errors.push(`${failed.length} address lookup(s) failed: ${Object.values(r.errors)[0]}`);
  }
  return out;
}

/** Scan one wallet. Throws only on cancellation; lookup failures land in scan.errors. */
export async function scanWallet(wallet: WatchWallet, api: ChainApi, opts: ScanOptions = {}): Promise<ScanResult> {
  const maxTxs = opts.maxTxsPerAddress ?? 500;
  const cap = opts.maxAddressesPerBranch ?? 1000;
  const batch = Math.min(opts.batchSize ?? 100, 100);
  const gap = Math.min(Math.max(Math.round(wallet.gapLimit) || 20, 1), 200);
  const progress = opts.onProgress ?? (() => {});
  const parsed = parseWatchInput(wallet.input);
  const errors = [...parsed.errors];
  const scanned: ScannedAddress[] = [];
  const resolvedScripts: Record<string, ScriptType> = {};

  // 1) Plain addresses: one batch of stats.
  const plain = parsed.sources.filter((s): s is Extract<WatchSource, { kind: "address" }> => s.kind === "address").map((s) => s.address);
  if (plain.length) {
    progress(`${wallet.name}: checking ${plain.length} address${plain.length === 1 ? "" : "es"}`);
    const st = await statsBatched(api, plain, batch, errors, opts.signal);
    for (const a of plain) if (st[a]) scanned.push({ address: a, branch: "address", index: null, stats: st[a], truncated: false });
  }

  // 2) HD sources: script type(s), then each branch with the gap limit. Patch 54: a plain xpub is scanned under EVERY
  // script type that shows activity in the first gap-limit addresses of either branch (one key used as bc1q… and 1…),
  // not just the first type found; nothing found = native SegWit.
  for (const src of parsed.sources) {
    if (src.kind !== "hd") continue;
    let scripts: ScriptType[];
    if (src.script !== "auto") scripts = [src.script];
    else if (wallet.resolvedScripts?.[`${src.key}${CHECKED}`]) scripts = scriptsFor(wallet.resolvedScripts, src.key);
    else {
      progress(`${wallet.name}: detecting the address types`);
      const probe = Math.min(gap, 20);
      const candidates = AUTO_ORDER.map((t) => ({ t, addrs: src.branches.flatMap((b) => deriveRange(src.key, b, 0, probe, t, src.network)) }));
      const st = await statsBatched(api, candidates.flatMap((c) => c.addrs), batch, errors, opts.signal);
      const hits = candidates.filter((c) => c.addrs.some((a) => used(st[a]))).map((c) => c.t);
      scripts = hits.length ? hits : ["p2wpkh"];
      Object.assign(resolvedScripts, resolvedEntries(src.key, scripts));
      if (!hits.length) errors.push("No activity found on any address type for this xpub yet; assuming native SegWit (bc1q).");
    }
    for (const script of scripts) {
      for (const branch of src.branches) {
        const label = branchLabel(branch);
        let next = 0;
        let lastUsed = -1;
        while (next - (lastUsed + 1) < gap && next < cap) {
          progress(`${wallet.name}: ${label} addresses ${next}-${next + gap - 1}${scripts.length > 1 ? ` (${script})` : ""}`);
          const addrs = deriveRange(src.key, branch, next, gap, script, src.network);
          const st = await statsBatched(api, addrs, batch, errors, opts.signal);
          addrs.forEach((a, i) => {
            if (used(st[a])) {
              lastUsed = next + i;
              scanned.push({ address: a, branch: label, index: next + i, stats: st[a], truncated: false });
            }
          });
          next += gap;
        }
        if (next >= cap) errors.push(`Stopped after ${cap} ${label} addresses (safety cap).`);
      }
    }
  }

  // 3) Transactions of every used address, a few at a time.
  const txs = new Map<string, ChainTx>();
  const active = scanned.filter((s) => used(s.stats));
  let done = 0;
  const queue = [...active];
  const worker = async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      if (opts.signal?.aborted) throw new DOMException("Scan cancelled", "AbortError");
      try {
        const r = await api.txs(s.address, maxTxs);
        for (const t of r.txs) txs.set(t.txid, t);
        s.truncated = !r.complete;
        if (r.stats) s.stats = r.stats;
      } catch (err) {
        if ((err as Error)?.name === "AbortError") throw err;
        errors.push(`Transactions of one address couldn't be loaded: ${(err as Error)?.message ?? "error"}`);
        s.truncated = true;
      }
      done++;
      progress(`${wallet.name}: transactions ${done}/${active.length} addresses`);
    }
  };
  await Promise.all([worker(), worker(), worker()]);

  const scan: WalletScan = {
    walletId: wallet.id,
    addresses: scanned,
    balance: scanned.reduce((sum, s) => sum + balanceOf(s.stats), 0),
    txids: [...txs.keys()],
    truncated: scanned.some((s) => s.truncated),
    scannedAt: new Date().toISOString(),
    errors: [...new Set(errors)],
  };
  return { scan, txs: [...txs.values()], resolvedScripts };
}

/** A scan's errors that mean "we couldn't ask" (as opposed to notes like "assuming native SegWit"): the result may be missing data. */
export const hasLookupFailures = (scan: Pick<WalletScan, "errors">) => scan.errors.some((e) => /address lookup\(s\) failed|couldn't be loaded|chain server|rate limiting|blocked/i.test(e));

/**
 * Is `next` (a scan with lookup failures) worse than the `prev` one that worked? Then the caller keeps prev's addresses,
 * balance and transactions and only shows next's errors: a rate-limited rescan must not turn a wallet's balance into zero.
 */
export function isWorseScan(prev: WalletScan | null | undefined, next: WalletScan): boolean {
  if (!prev || !hasLookupFailures(next) || hasLookupFailures(prev)) return false;
  return next.addresses.length < prev.addresses.length || next.txids.length < prev.txids.length;
}
