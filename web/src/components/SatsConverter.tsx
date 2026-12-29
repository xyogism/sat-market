"use client";

/**
 * Dollars -> sats converter: "How much does $1,000 cost in sats?"
 *
 * The server passes in BTC prices (the latest one plus the daily close nearest
 * 1, 2 and 5 years ago, see getConverterPrices in lib/queries.ts). Everything
 * else is plain arithmetic, so the numbers update instantly as you type,
 * without another request to the server.
 *
 * This is a client component because it reacts to typing and button clicks.
 */
import { useState } from "react";
import { Change } from "./Change";
import { type BtcPrices, parseUsd, usdToSats } from "@/lib/convert";
import { formatBtc, formatDate, formatSats, formatSatsNumber, formatUsd } from "@/lib/format";

/** Quick-pick amounts, shown as "$1", "$100", "$1,000", "$10,000". */
const PRESETS = [1, 100, 1_000, 10_000];

export function SatsConverter({ prices }: { prices: BtcPrices }) {
  // Keep the raw text the user typed (so "1,0" or "" don't get "corrected"
  // under their fingers) and parse it on every render.
  const [input, setInput] = useState("1000");
  const usd = parseUsd(input); // null while the box is empty or invalid
  const sats = usd === null ? null : usdToSats(usd, prices.btcUsd);

  // The headline compares today with the OLDEST horizon we have data for.
  const oldest = prices.history[prices.history.length - 1];

  return (
    <section className="rounded-xl border border-line bg-card p-4 sm:p-6">
      <h2 className="text-lg font-semibold">
        How much does <span className="text-btc">{usd === null ? "$…" : formatUsd(usd)}</span> cost in sats?
      </h2>

      {/* Amount input + quick presets */}
      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative">
          <span className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 text-muted">$</span>
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            inputMode="decimal"
            aria-label="Amount in US dollars"
            className={`w-full rounded-lg border bg-bg py-3 pr-4 pl-8 font-mono focus:ring-2 focus:ring-btc focus:outline-none sm:w-48 ${
              usd === null ? "border-down" : "border-line"
            }`}
          />
        </div>
        <div className="flex flex-wrap gap-1">
          {PRESETS.map((p) => (
            <button
              key={p}
              onClick={() => setInput(String(p))}
              className={`rounded-md px-3 py-1.5 text-sm font-medium ${
                p === usd ? "bg-btc text-black" : "text-muted hover:bg-line hover:text-white"
              }`}
            >
              ${p.toLocaleString("en-US")}
            </button>
          ))}
        </div>
      </div>

      {usd === null || sats === null ? (
        <p className="mt-5 text-sm text-muted">Enter a dollar amount, e.g. 1000.</p>
      ) : (
        <>
          {/* Today */}
          <div className="mt-5">
            <p className="font-mono text-3xl font-semibold text-btc sm:text-4xl">{formatSats(sats)}</p>
            <p className="mt-1 font-mono text-sm text-muted">
              {formatBtc(sats)} · at {formatUsd(prices.btcUsd)}/BTC
            </p>
          </div>

          {/* The same dollars in the past. Skipped entirely if we have no history. */}
          {oldest && (
            <div className="mt-5 border-t border-line pt-4">
              <p className="text-sm">
                {formatUsd(usd)} bought{" "}
                <span className="font-mono">{formatSats(usdToSats(usd, oldest.btcUsd))}</span> {oldest.label};
                today it buys <span className="font-mono">{formatSatsNumber(sats)}</span> (
                <Change value={sats / usdToSats(usd, oldest.btcUsd) - 1} />
                ).
              </p>

              <ul className="mt-3 divide-y divide-line text-sm">
                {prices.history.map((h) => {
                  const then = usdToSats(usd, h.btcUsd);
                  return (
                    <li key={h.label} className="flex items-baseline justify-between gap-4 py-2">
                      <div>
                        <div>{h.label}</div>
                        <div className="text-xs text-muted">
                          {formatDate(h.date)} · BTC {formatUsd(h.btcUsd)}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-mono">{formatSats(then)}</div>
                        <div className="text-xs">
                          <Change value={sats / then - 1} /> <span className="text-muted">to today</span>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>

              <p className="mt-2 text-xs text-muted">
                Negative means your dollars buy fewer sats today than they did back then: the dollar lost
                purchasing power measured in bitcoin. Past prices are BTC daily closes (UTC).
              </p>
            </div>
          )}
        </>
      )}
    </section>
  );
}
