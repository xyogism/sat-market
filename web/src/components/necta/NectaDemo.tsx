"use client";

/**
 * /standard/flows: the NECTA Map as a watch-only "paste an address" demo.
 *
 * Stateless by design:
 *   - the addresses, xpubs or descriptors you paste stay in this page's memory
 *     (React state) and are gone on reload: nothing goes to localStorage,
 *     cookies or Sat Market's server;
 *   - the chain lookups go straight from this browser to mempool.space's
 *     public API (lib/necta/browserApi.ts), never through our server;
 *   - private keys and seed phrases are refused before anything is looked up
 *     (lib/necta/secrets.ts, via parseWatchInput).
 *
 * BTC/USD for the dollar column comes from this site's own /api/btc/daily
 * (public price history, no addresses in the request); without it the page
 * still shows sats.
 */
import { useCallback, useMemo, useRef, useState } from "react";
import { BalanceChart } from "./BalanceChart";
import { TxTable } from "./TxTable";
import { formatBtcAmount, formatSatsNumber, formatUsdWhole } from "@/lib/format";
import { browserChainApi } from "@/lib/necta/browserApi";
import { parseWatchInput } from "@/lib/necta/derive";
import { type AccountInfo, balanceSeries, buildMovements, DAY_SECONDS, type Movement, SATS } from "@/lib/necta/flows";
import { scanWallet } from "@/lib/necta/scan";
import type { ChainTx, LabelId, WatchWallet } from "@/lib/necta/types";

export const MEMPOOL_API = "https://mempool.space/api";
const EXPLORER = "https://mempool.space";
const WALLET_ID = "demo";

type Scan = { owners: Map<string, string>; txs: ChainTx[]; account: AccountInfo; errors: string[]; addressCount: number; today: number };

/** Daily closes from /api/btc/daily as a day -> USD lookup (null when unavailable). */
async function loadPrices(): Promise<((day: number) => number | null) | null> {
  try {
    const res = await fetch("/api/btc/daily");
    if (!res.ok) return null;
    const { closes } = (await res.json()) as { closes: [number, number][] };
    if (!Array.isArray(closes) || closes.length === 0) return null;
    const map = new Map(closes);
    const last = closes[closes.length - 1];
    return (day: number) => map.get(day) ?? (day >= last[0] ? last[1] : null);
  } catch {
    return null;
  }
}

export function NectaDemo() {
  const [input, setInput] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [scan, setScan] = useState<Scan | null>(null);
  // Labels you pick in the table: this page's memory only, like everything else here.
  const [labels, setLabels] = useState<Record<string, LabelId>>({});
  const [error, setError] = useState<string | null>(null);
  const [priceOn, setPriceOn] = useState<((day: number) => number | null) | null>(null);
  const abort = useRef<AbortController | null>(null);

  const lookUp = useCallback(async () => {
    const parsed = parseWatchInput(input);
    if (parsed.secret) {
      setInput("");
      setScan(null);
      setError(`${parsed.errors[0]} Nothing was looked up, and the text was cleared.`);
      return;
    }
    if (parsed.sources.length === 0) {
      setScan(null);
      setError(parsed.errors[0] ?? "Paste a bitcoin address (or an xpub / descriptor) first.");
      return;
    }
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setBusy(true);
    setError(null);
    setStatus("Looking up on mempool.space…");
    try {
      const wallet: WatchWallet = { id: WALLET_ID, name: "Pasted", input, gapLimit: 20, addedAt: new Date().toISOString() };
      const [scanned, prices] = await Promise.all([
        scanWallet(wallet, browserChainApi(MEMPOOL_API, ctrl.signal), { signal: ctrl.signal, onProgress: setStatus, maxTxsPerAddress: 500 }),
        priceOn ? Promise.resolve(priceOn) : loadPrices(),
      ]);
      if (ctrl.signal.aborted) return;
      if (prices && !priceOn) setPriceOn(() => prices);
      const owners = new Map(scanned.scan.addresses.map((a) => [a.address, WALLET_ID]));
      const account: AccountInfo = { id: WALLET_ID, name: "Pasted", kind: "wallet", balance: scanned.scan.balance, truncated: scanned.scan.truncated };
      setLabels({});
      setScan({ owners, txs: scanned.txs, account, errors: scanned.scan.errors, addressCount: scanned.scan.addresses.length, today: Math.floor(Date.now() / 1000 / DAY_SECONDS) });
    } catch (err) {
      if ((err as Error)?.name === "AbortError") return;
      setError(err instanceof Error ? err.message : "The lookup failed.");
    } finally {
      if (abort.current === ctrl) {
        setBusy(false);
        setStatus(null);
      }
    }
  }, [input, priceOn]);

  const clear = () => {
    abort.current?.abort();
    setInput("");
    setScan(null);
    setLabels({});
    setError(null);
    setStatus(null);
    setBusy(false);
  };

  const today = scan?.today ?? 0; // set when the lookup finishes (never during render)
  const result = useMemo<{ movements: Movement[]; account: AccountInfo; errors: string[]; addressCount: number; truncated: boolean } | null>(
    () =>
      scan
        ? { movements: buildMovements({ owners: scan.owners, txs: scan.txs, exchanges: [], labels, today }), account: scan.account, errors: scan.errors, addressCount: scan.addressCount, truncated: scan.account.truncated }
        : null,
    [scan, labels, today],
  );
  const setLabel = useCallback((key: string, label: LabelId | null) => {
    setLabels((l) => {
      const next = { ...l };
      if (label) next[key] = label;
      else delete next[key];
      return next;
    });
  }, []);
  const points = useMemo(() => (result ? balanceSeries(result.movements, [result.account], null, today) : []), [result, today]);
  const price = priceOn ?? (() => null);
  const received = result ? result.movements.reduce((s, m) => s + Math.max(0, m.deltas[WALLET_ID] ?? 0), 0) : 0;
  const sent = result ? result.movements.reduce((s, m) => s + Math.max(0, -(m.deltas[WALLET_ID] ?? 0)), 0) : 0;
  const nowUsd = result && priceOn ? (result.account.balance / SATS) * (priceOn(today) ?? 0) : null;

  return (
    <div className="flex flex-col gap-5" data-testid="necta-demo">
      <section className="flex flex-col gap-3 rounded-xl border border-line bg-card p-4 sm:p-5">
        <div>
          <h2 className="text-xl font-semibold tracking-tight">
            NECTA Map: look up any <span className="text-btc">bitcoin address</span>
          </h2>
          <p className="mt-1 max-w-3xl text-sm text-muted">
            Paste one or more addresses (or a watch-only xpub / descriptor) to see the balance over time and every transaction. Watch-only and stateless: your browser asks
            mempool.space directly, nothing is sent to or saved by Sat Market, and it&apos;s all gone when you leave the page. Never paste a private key or seed phrase.
          </p>
        </div>
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void lookUp();
          }}
        >
          <label htmlFor="necta-input" className="sr-only">
            Bitcoin address, xpub or descriptor
          </label>
          <textarea
            id="necta-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            rows={3}
            spellCheck={false}
            autoComplete="off"
            placeholder="bc1q… (one per line)"
            className="w-full rounded-lg border border-line bg-bg px-3 py-2 font-mono text-sm outline-none focus:border-btc"
          />
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={busy} className="rounded-lg bg-btc px-4 py-2 text-sm font-semibold text-black hover:bg-btc/90 disabled:opacity-60">
              {busy ? "Looking up…" : "Look up"}
            </button>
            {(input || scan) && (
              <button type="button" onClick={clear} className="text-sm text-muted hover:text-white">
                Clear
              </button>
            )}
            {status && <span className="text-xs text-muted">{status}</span>}
          </div>
        </form>
        {error && (
          <p role="alert" className="rounded-lg border border-down/50 p-3 text-sm text-down">
            {error}
          </p>
        )}
      </section>

      {result && (
        <>
          <section className="grid gap-3 sm:grid-cols-4">
            <Stat label="Balance" value={formatBtcAmount(result.account.balance / SATS, 8)} sub={nowUsd !== null ? formatUsdWhole(nowUsd) : `${formatSatsNumber(result.account.balance)} sats`} />
            <Stat label="Received" value={formatBtcAmount(received / SATS, 8)} />
            <Stat label="Sent" value={formatBtcAmount(sent / SATS, 8)} />
            <Stat label="Transactions" value={String(result.movements.length)} sub={`${result.addressCount} address${result.addressCount === 1 ? "" : "es"}`} />
          </section>
          {result.errors.length > 0 && <p className="text-xs text-muted">{result.errors.join(" · ")}</p>}
          {result.account.truncated && <p className="text-xs text-muted">Only the newest 500 transactions per address were loaded.</p>}
          {points.length > 1 && (
            <section className="rounded-xl border border-line bg-card p-4">
              <h3 className="mb-2 text-sm font-medium">Balance over time</h3>
              <BalanceChart points={points} priceOn={price} />
            </section>
          )}
          <section className="rounded-xl border border-line bg-card p-4">
            <h3 className="mb-2 text-sm font-medium">Transactions</h3>
            <TxTable movements={result.movements} accounts={[result.account]} selected={null} labels={labels} setLabel={setLabel} priceOn={price} explorerUrl={EXPLORER} />
          </section>
        </>
      )}
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-line bg-card px-4 py-3">
      <div className="text-xs text-muted">{label}</div>
      <div className="font-mono text-lg">{value}</div>
      {sub && <div className="text-xs text-muted">{sub}</div>}
    </div>
  );
}
