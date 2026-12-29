"use client";

/**
 * Every movement in the selection, newest first: amount in sats, the USD
 * value at the time (what the exchange reported for buys and sells, else
 * that day's BTC close), the fee, and a label the user can change (stored
 * in this browser only). Labels decide where external flows land in the
 * diagram (Income, Spending...).
 */
import { useState } from "react";
import { formatSatsNumber, formatUsd } from "@/lib/format";
import { type AccountInfo, type Movement, netFor } from "@/lib/necta/flows";
import { LABELS, type LabelId } from "@/lib/necta/types";

const KIND_TEXT: Record<string, string> = {
  receive: "Received",
  send: "Sent",
  internal: "Between your wallets",
  self: "Consolidation",
  mixed: "Coinjoin / mixed",
  buy: "Bought",
  sell: "Sold",
  deposit: "Deposit",
  withdrawal: "Withdrawal",
  reward: "Reward",
  fee: "Fee",
  transfer: "Transfer",
  other: "Other",
};

const PAGE = 50;
const short = (s: string) => (s.length > 16 ? `${s.slice(0, 8)}…${s.slice(-6)}` : s);

export function TxTable({
  movements,
  accounts,
  selected,
  labels,
  setLabel,
  priceOn,
  explorerUrl,
}: {
  movements: Movement[];
  accounts: AccountInfo[];
  selected: Set<string> | null;
  labels: Record<string, LabelId>;
  setLabel: (key: string, label: LabelId | null) => void;
  priceOn: (day: number) => number | null;
  explorerUrl: string;
}) {
  const [shown, setShown] = useState(PAGE);
  const name = (id: string) => accounts.find((a) => a.id === id)?.name ?? "?";
  if (movements.length === 0) return <p className="py-6 text-center text-sm text-muted">No transactions in this selection.</p>;

  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] text-sm">
          <thead className="text-left text-xs text-muted">
            <tr className="border-b border-line">
              <th className="py-2 pr-3 font-medium">Date (UTC)</th>
              <th className="py-2 pr-3 font-medium">Account</th>
              <th className="py-2 pr-3 font-medium">What</th>
              <th className="py-2 pr-3 text-right font-medium">sats</th>
              <th className="py-2 pr-3 text-right font-medium">USD then</th>
              <th className="py-2 pr-3 text-right font-medium">Fee (sats)</th>
              <th className="py-2 pr-3 font-medium">Label</th>
              <th className="py-2 font-medium">Transaction</th>
            </tr>
          </thead>
          <tbody>
            {movements.slice(0, shown).map((m) => {
              const net = netFor(m, selected);
              const price = priceOn(m.day);
              const external = m.externalIn + m.externalOut;
              const usd = m.usd !== null && external > 0 ? Math.sign(net) * m.usd : price !== null ? (net / 1e8) * price : null;
              const internal = m.internal > 0 && external === 0;
              return (
                <tr key={m.key} className="border-b border-line/60 align-top">
                  <td className="py-1.5 pr-3 font-mono text-xs whitespace-nowrap">
                    {m.time === null ? <span className="text-yellow-300">unconfirmed</span> : new Date(m.time * 1000).toISOString().slice(0, 16).replace("T", " ")}
                  </td>
                  <td className="py-1.5 pr-3 text-xs">{Object.keys(m.deltas).map(name).join(" → ")}</td>
                  <td className="py-1.5 pr-3 text-xs">
                    {KIND_TEXT[m.kind] ?? m.kind}
                    {m.matchedWith && <span className="ml-1 rounded bg-teal-400/15 px-1 text-[10px] text-teal-300">internal</span>}
                    {m.note && <div className="text-[11px] text-muted">{m.note}</div>}
                  </td>
                  <td className={`py-1.5 pr-3 text-right font-mono text-xs ${internal ? "text-teal-300" : net > 0 ? "text-up" : net < 0 ? "text-down" : "text-muted"}`}>
                    {net > 0 ? "+" : ""}
                    {formatSatsNumber(net)}
                  </td>
                  <td className="py-1.5 pr-3 text-right font-mono text-xs">{usd === null ? "–" : formatUsd(usd)}</td>
                  <td className="py-1.5 pr-3 text-right font-mono text-xs text-muted">{m.fee ? formatSatsNumber(m.fee) : ""}</td>
                  <td className="py-1.5 pr-3">
                    <select
                      aria-label="Label"
                      value={labels[m.key] ?? ""}
                      onChange={(e) => setLabel(m.key, (e.target.value || null) as LabelId | null)}
                      className="max-w-[10rem] rounded border border-line bg-bg px-1.5 py-0.5 text-xs"
                    >
                      <option value="">{m.autoLabel ? `Auto: ${LABELS.find((l) => l.id === m.autoLabel)?.label}` : "Unlabeled"}</option>
                      {LABELS.map((l) => (
                        <option key={l.id} value={l.id} title={l.hint}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-1.5 font-mono text-xs">
                    {m.txid ? (
                      <a href={`${explorerUrl}/tx/${m.txid}`} target="_blank" rel="noreferrer" className="text-btc hover:underline" title={m.txid}>
                        {short(m.txid)}
                      </a>
                    ) : (
                      <span className="text-muted">{m.source === "exchange" ? "exchange record" : ""}</span>
                    )}
                    {m.counterparties.length > 0 && <div className="text-[11px] text-muted" title={m.counterparties.join("\n")}>{m.counterparties.map(short).join(", ")}</div>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between text-xs text-muted">
        <span>
          Showing {Math.min(shown, movements.length)} of {movements.length.toLocaleString("en-US")}
        </span>
        {shown < movements.length && (
          <button type="button" onClick={() => setShown((s) => s + PAGE * 4)} className="rounded border border-line px-2 py-1 hover:text-white">
            Show more
          </button>
        )}
      </div>
    </div>
  );
}
