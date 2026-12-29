/**
 * The slides of /present (plus a title), as plain server-rendered
 * markup. Every number comes from `PresentData` (database rows and the
 * calculator's own functions); a missing piece renders a placeholder of the
 * same size, never an invented number.
 */
import Link from "next/link";
import type { ReactNode } from "react";
import { formatUsd, formatUsdWhole } from "@/lib/format";
import { formatGoodsUsd, formatMonth, formatSatsOrBtc } from "@/lib/goods";
import { fromLabel, fromShort, pageQuery } from "@/lib/startDate";
import { formatSatUsd } from "@/lib/present";
import type { PresentData } from "@/lib/presentData";
import { isoFromDay } from "@/lib/standard/days";
import type { BenchmarkResult } from "@/lib/standard/benchmark";
import { QrCode } from "./QrCode";
import type { DeckSlide } from "./Deck";

export const PRESENT_URL = "https://www.satmarket.world/standard";

const H1 = "text-[clamp(2rem,5.2vw,5.5rem)] leading-[1.05] font-semibold tracking-tight";
const H2 = "text-[clamp(1.6rem,3.6vw,3.6rem)] leading-[1.1] font-semibold tracking-tight";
const LEAD = "max-w-[60ch] text-[clamp(1rem,1.6vw,1.75rem)] leading-snug text-muted";
const KICKER = "mb-3 text-[clamp(.75rem,1vw,1.1rem)] tracking-[.2em] text-btc uppercase";
const CARD = "rounded-2xl border border-line bg-card";
const MONO = "font-mono tabular-nums";

/** A same-size placeholder for data that isn't available. */
function Missing({ what, h = "h-40" }: { what: string; h?: string }) {
  return (
    <div className={`${CARD} ${h} flex items-center justify-center px-6 text-center text-muted`} role="status">
      {what} isn&apos;t available right now.
    </div>
  );
}

const pct = (x: number | null | undefined, digits = 1) =>
  x == null || !Number.isFinite(x) ? "n/a" : `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x * 100).toFixed(digits)}%`;
const signed = (x: number) => (x > 0 ? "up" : x < 0 ? "down" : "muted");
const tone = (x: number, invert = false) => {
  const s = signed(x);
  if (s === "muted") return "text-muted";
  return (s === "up") !== invert ? "text-up" : "text-down";
};

export function buildSlides(d: PresentData): DeckSlide[] {
  return [
    { id: "title", title: "Sat Market", node: <TitleSlide d={d} /> },
    { id: "sat", title: "What is a sat?", node: <SatSlide d={d} /> },
    { id: "prices", title: `Dollars vs sats, ${fromShort(d.from)} vs today`, node: <PricesSlide d={d} /> },
    { id: "calculator", title: "The calculator", node: <CalculatorSlide d={d} /> },
    { id: "try", title: "Try it", node: <TrySlide /> },
    { id: "risks", title: "The honest risks", node: <RisksSlide d={d} /> },
  ];
}

// --- 0. title ---------------------------------------------------------------

function TitleSlide({ d }: { d: PresentData }) {
  return (
    <div className="flex flex-col gap-6">
      <p className={KICKER}>Sat Market · a lecture</p>
      <h1 className={H1}>
        What if we measured money in <span className="text-btc">bitcoin</span>?
      </h1>
      <p className={LEAD}>
        Same groceries, same house, same paycheck. A different ruler. A short talk with live numbers from our database (U.S. averages).
      </p>
      <p className="text-sm text-muted">
        Use ← → (or swipe, or the buttons). {d.btc ? `Bitcoin prices as of ${d.btc.asOf}.` : ""} Comparisons start in {fromLabel(d.from)}
        (change it in the top bar).
      </p>
    </div>
  );
}

// --- 1. what is a sat -------------------------------------------------------

function SatSlide({ d }: { d: PresentData }) {
  return (
    <div className="flex flex-col gap-8">
      <div>
        <p className={KICKER}>1 · The unit</p>
        <h2 className={H2}>
          A <span className="text-btc">sat</span> is the smallest piece of a bitcoin.
        </h2>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <BigCard label="One bitcoin" value="100,000,000" unit="sats" note="always, by definition" />
        {d.btc ? (
          <>
            <BigCard label="One dollar buys" value={Math.round(d.btc.satsPerUsd).toLocaleString("en-US")} unit="sats" note={`bitcoin at ${formatUsd(d.btc.usd)}`} accent />
            <BigCard label="One sat is worth" value={formatSatUsd(d.btc.usdPerSat)} unit="" note={`as of ${d.btc.asOf}`} />
          </>
        ) : (
          <div className="md:col-span-2">
            <Missing what="Today's bitcoin price" h="h-full min-h-40" />
          </div>
        )}
      </div>
      <p className={LEAD}>
        Think of cents: a dollar is 100 of them. A bitcoin is 100 million sats, so prices in sats are whole numbers
        people can read. <span className="text-white">The rest of this talk asks one question: if we price things in sats
        instead of dollars, what do we learn?</span>
      </p>
    </div>
  );
}

function BigCard({ label, value, unit, note, accent = false }: { label: string; value: string; unit: string; note: string; accent?: boolean }) {
  return (
    <div className={`${CARD} flex min-h-40 flex-col justify-between p-6`}>
      <p className="text-[clamp(.9rem,1.3vw,1.4rem)] text-muted">{label}</p>
      <p className={`${MONO} text-[clamp(1.8rem,4vw,4.2rem)] leading-none font-semibold ${accent ? "text-btc" : ""}`}>
        {value} {unit && <span className="text-[.45em] font-normal text-muted">{unit}</span>}
      </p>
      <p className="text-sm text-muted">{note}</p>
    </div>
  );
}

// --- 2. dollars vs sats -----------------------------------------------------

function PricesSlide({ d }: { d: PresentData }) {
  const goods = d.goods && d.goods.length > 0 ? d.goods : null;
  return (
    <div className="flex flex-col gap-5">
      <div>
        <p className={KICKER}>2 · The same things, two rulers</p>
        <h2 className={H2}>
          Pricier in dollars. <span className="text-btc">Cheaper in sats.</span>
        </h2>
      </div>
      {goods ? (
        <>
          <div className={`${CARD} overflow-hidden`}>
            <div className="hidden grid-cols-[1.3fr_1.5fr_1.5fr] gap-4 border-b border-line px-5 py-2 text-sm text-muted md:grid">
              <span>
                {formatMonth(goods[0].firstMonth)} → {formatMonth(goods[0].month)} · U.S. average
              </span>
              <span>In dollars</span>
              <span className="text-btc">In sats</span>
            </div>
            <ul className="divide-y divide-line">
              {goods.map((g) => (
                <li key={g.slug} className="grid grid-cols-2 items-center gap-x-4 gap-y-1 px-5 py-[clamp(.4rem,1vh,.9rem)] md:grid-cols-[1.3fr_1.5fr_1.5fr]">
                  <Link href={`/goods/${g.slug}${pageQuery({ from: d.from })}`} className="col-span-2 text-[clamp(.95rem,1.5vw,1.6rem)] font-medium hover:text-btc md:col-span-1">
                    {g.label}
                    {g.late && <span className="text-xs text-amber-300/80"> · starts {formatMonth(g.firstMonth)}</span>}
                  </Link>
                  <p className={`${MONO} text-[clamp(.85rem,1.35vw,1.5rem)]`}>
                    {formatGoodsUsd(g.firstUsd)} → {formatGoodsUsd(g.usd)}
                    <span className={`ml-2 text-[.8em] ${tone(g.changeUsd, true)}`}>{pct(g.changeUsd, 0)}</span>
                  </p>
                  <p className={`${MONO} text-[clamp(.85rem,1.35vw,1.5rem)] text-btc`}>
                    {formatSatsOrBtc(g.firstSats)} → {formatSatsOrBtc(g.sats)}
                    <span className={`ml-2 text-[.8em] ${tone(g.changeSats, true)}`}>{pct(g.changeSats, 1)}</span>
                  </p>
                </li>
              ))}
            </ul>
          </div>
          <p className="max-w-[90ch] text-[clamp(.8rem,1.1vw,1.15rem)] text-muted">
            Green = cheaper, red = pricier. In sats, prices fall because each sat has bought more as bitcoin&apos;s price
            rose. Bitcoin has also been very volatile (see the last slide), so this is a measuring stick, not a promise.
            Sources: BLS, FRED, The Economist, company price lists; see /goods.
          </p>
        </>
      ) : (
        <Missing what="Everyday prices" h="h-80" />
      )}
    </div>
  );
}

// --- 3. the calculator ------------------------------------------------------

function CalculatorSlide({ d }: { d: PresentData }) {
  const x = d.dca;
  const stocks = x?.comparison.stocks;
  const btc = x?.comparison.bitcoin;
  return (
    <div className="flex flex-col gap-5">
      <div>
        <p className={KICKER}>3 · The calculator</p>
        <h2 className={H2}>
          $1,000 a month since {x ? fromShort(x.startIso.slice(0, 7)) : fromShort(d.from)}: <span className="text-btc">dollars, stocks or bitcoin?</span>
        </h2>
      </div>
      {x && stocks && btc ? (
        <>
          <div className="grid gap-4 md:grid-cols-3">
            <OutcomeCard title="Kept in dollars" sub="cash, no interest" usd={x.contributedUsd} btcAmount={null} gain={0} putIn={x.contributedUsd} />
            <OutcomeCard title="S&P 500 index fund" sub="the conventional advice" r={stocks} putIn={x.contributedUsd} />
            <OutcomeCard title="Bitcoin" sub="same dollars, same days" r={btc} accent putIn={x.contributedUsd} />
          </div>
          <DcaChart chart={x.chart} />
          <p className="text-[clamp(.75rem,1.05vw,1.1rem)] leading-snug text-muted">
            {formatUsdWhole(x.monthlyUsd)} every month, {x.startIso.slice(0, 7)} → {x.endIso} ({x.months} months,{" "}
            {formatUsdWhole(x.contributedUsd)} in). Pre-tax; the S&amp;P 500 is the FRED price index (to {x.stockAsOf.slice(0, 7)}) plus an assumed{" "}
            {(x.dividendYield * 100).toFixed(1)}%/yr reinvested dividend yield. <span className="text-white">Hindsight: the first purchase bought bitcoin at {formatUsd(x.startBtcUsd)}</span>; a later start looks very different. Drawdowns use monthly samples, so they understate
            bitcoin&apos;s daily swings. Dave Ramsey suggests investing 15% of income in index funds; the{" "}
            <Link href="/standard" className="text-white underline decoration-line underline-offset-4 hover:text-btc">
              calculator
            </Link>{" "}
            runs this with your own income, taxes and projections.
          </p>
        </>
      ) : (
        <Missing what="The calculator example" h="h-80" />
      )}
    </div>
  );
}

function OutcomeCard({
  title,
  sub,
  r,
  usd,
  btcAmount,
  gain,
  putIn,
  accent = false,
}: {
  title: string;
  sub: string;
  r?: BenchmarkResult;
  usd?: number;
  btcAmount?: number | null;
  gain?: number;
  putIn: number;
  accent?: boolean;
}) {
  const value = r ? r.endValueUsd : (usd ?? 0);
  const sats = r ? r.endValueSats : btcAmount;
  return (
    <div className={`${CARD} flex flex-col gap-1 p-5 ${accent ? "border-btc/60" : ""}`}>
      <p className="text-[clamp(.9rem,1.3vw,1.4rem)] font-medium">
        {title} <span className="text-[.8em] font-normal text-muted">· {sub}</span>
      </p>
      <p className={`${MONO} text-[clamp(1.6rem,3.4vw,3.6rem)] leading-none font-semibold ${accent ? "text-btc" : ""}`}>{formatUsdWhole(value)}</p>
      <p className={`${MONO} text-[clamp(.8rem,1.2vw,1.3rem)] text-muted`}>
        {sats != null ? `= ${formatSatsOrBtc(sats)} · ${(value / putIn).toFixed(1)}× what went in` : "just the dollars put in, before inflation"}
      </p>
      {r ? (
        <dl className="mt-1 grid grid-cols-2 gap-x-3 text-[clamp(.75rem,1.1vw,1.15rem)]">
          <dt className="text-muted">Worst drop</dt>
          <dd className={`${MONO} text-right text-down`}>{pct(r.maxDrawdown, 0)}</dd>
          <dt className="text-muted">Worst 12 months</dt>
          <dd className={`${MONO} text-right text-down`}>{r.worst12 ? pct(r.worst12.change, 0) : "n/a"}</dd>
          <dt className="text-muted">After est. tax if sold</dt>
          <dd className={`${MONO} text-right`}>{r.afterTaxUsd != null ? formatUsdWhole(r.afterTaxUsd) : "n/a"}</dd>
        </dl>
      ) : (
        <dl className="mt-1 grid grid-cols-2 gap-x-3 text-[clamp(.75rem,1.1vw,1.15rem)]">
          <dt className="text-muted">Worst drop</dt>
          <dd className={`${MONO} text-right`}>0%</dd>
          <dt className="text-muted">Gain</dt>
          <dd className={`${MONO} text-right`}>{formatUsdWhole(gain ?? 0)}</dd>
        </dl>
      )}
    </div>
  );
}

/** Value of each plan over time: a server-drawn SVG (fixed size, no JS). */
function DcaChart({ chart }: { chart: { day: number; contributed: number; stocks: number; bitcoin: number }[] }) {
  const W = 1000;
  const H = 260;
  const pad = { l: 8, r: 8, t: 10, b: 22 };
  const maxV = Math.max(...chart.flatMap((p) => [p.contributed, p.stocks, p.bitcoin]), 1);
  const d0 = chart[0].day;
  const d1 = chart[chart.length - 1].day;
  const x = (day: number) => pad.l + ((day - d0) / Math.max(d1 - d0, 1)) * (W - pad.l - pad.r);
  const y = (v: number) => H - pad.b - (v / maxV) * (H - pad.t - pad.b);
  const line = (f: (p: (typeof chart)[number]) => number) => chart.map((p, i) => `${i ? "L" : "M"}${x(p.day).toFixed(1)} ${y(f(p)).toFixed(1)}`).join("");
  const years = [];
  for (let yr = new Date(d0 * 86_400_000).getUTCFullYear() + 1; ; yr++) {
    const day = Date.UTC(yr, 0, 1) / 86_400_000;
    if (day > d1) break;
    years.push({ yr, day });
  }
  const last = chart[chart.length - 1];
  return (
    <figure className={`${CARD} p-3`}>
      <svg viewBox={`0 0 ${W} ${H}`} className="aspect-[1000/260] w-full" role="img" aria-label="Value over time of $1,000 a month kept in dollars, in an S&P 500 index fund and in bitcoin">
        {[0.5, 1].map((f) => (
          <line key={f} x1={pad.l} x2={W - pad.r} y1={y(maxV * f)} y2={y(maxV * f)} stroke="#26262f" strokeWidth="1" />
        ))}
        {years
          .filter((_, i) => i % 2 === 0)
          .map(({ yr, day }) => (
            <text key={yr} x={x(day)} y={H - 6} fill="#8b8b98" fontSize="13" textAnchor="middle">
              {yr}
            </text>
          ))}
        <path d={line((p) => p.contributed)} fill="none" stroke="#8b8b98" strokeWidth="2" strokeDasharray="5 5" />
        <path d={line((p) => p.stocks)} fill="none" stroke="#60a5fa" strokeWidth="3" />
        <path d={line((p) => p.bitcoin)} fill="none" stroke="#f7931a" strokeWidth="3" />
        <text x={W - pad.r} y={y(last.bitcoin) - 6} fill="#f7931a" fontSize="14" textAnchor="end">
          Bitcoin {formatUsdWhole(last.bitcoin)}
        </text>
      </svg>
      <figcaption className="flex flex-wrap gap-x-5 gap-y-1 px-2 pt-1 text-[clamp(.7rem,1vw,1.05rem)] text-muted">
        <span><span className="text-muted">╌╌</span> money put in</span>
        <span><span className="text-[#60a5fa]">━</span> S&amp;P 500 fund</span>
        <span><span className="text-btc">━</span> bitcoin</span>
      </figcaption>
    </figure>
  );
}

// --- 4. try it --------------------------------------------------------------

function TrySlide() {
  return (
    <div className="grid items-center gap-10 md:grid-cols-[1.4fr_1fr]">
      <div className="flex flex-col gap-6">
        <div>
          <p className={KICKER}>4 · Try it</p>
          <h2 className={H2}>
            Put <span className="text-btc">your</span> numbers in.
          </h2>
        </div>
        <p className="font-mono text-[clamp(1.1rem,2.7vw,3rem)] whitespace-nowrap text-btc">www.satmarket.world/standard</p>
        <ul className="flex max-w-[48ch] flex-col gap-2 text-[clamp(1rem,1.6vw,1.75rem)] text-muted">
          <li>
            <span className="text-white">1.</span> Enter your income and what you spend.
          </li>
          <li>
            <span className="text-white">2.</span> Pick a date to switch, then compare dollars, stocks and bitcoin.
          </li>
          <li>
            <span className="text-white">3.</span> Look at the bad years too.
          </li>
        </ul>
        <p className="text-sm text-muted">Free. The calculator runs in your browser.</p>
      </div>
      <div className="mx-auto w-full max-w-[min(30rem,60vw,50vh)]">
        <QrCode text={PRESENT_URL} label={`QR code for ${PRESENT_URL}`} className="aspect-square w-full rounded-2xl" />
        <p className="mt-3 text-center text-sm text-muted">Scan with your phone camera</p>
      </div>
    </div>
  );
}

// --- 5. risks ---------------------------------------------------------------

function RisksSlide({ d }: { d: PresentData }) {
  const r = d.risk;
  const top = r?.episodes.slice(0, 3) ?? [];
  const drops = top.map((e) => Math.round(-e.drop * 100)).sort((a, b) => a - b);
  const range = top.length >= 2 ? (drops[0] === drops[drops.length - 1] ? `${drops[0]}%` : `${drops[0]}–${drops[drops.length - 1]}%`) : top.length === 1 ? `${drops[0]}%` : null;
  return (
    <div className="flex flex-col gap-6">
      <div>
        <p className={KICKER}>5 · The honest part</p>
        <h2 className={H2}>
          {range ? (
            <>
              Bitcoin has fallen <span className="text-down">{range}</span>, more than once.
            </>
          ) : (
            <>Bitcoin can fall hard, and has.</>
          )}
        </h2>
      </div>
      {r ? (
        <div className="grid gap-4 md:grid-cols-3">
          {top.length > 0 ? (
            top.map((e) => (
              <div key={e.peakDay} className={`${CARD} p-5`}>
                <p className={`${MONO} text-[clamp(2rem,4.6vw,5rem)] leading-none font-semibold text-down`}>{pct(e.drop, 0)}</p>
                <p className="mt-2 text-[clamp(.85rem,1.2vw,1.3rem)]">
                  {formatUsd(e.peakUsd)} → {formatUsd(e.troughUsd)}
                </p>
                <p className="text-sm text-muted">
                  {isoFromDay(e.peakDay).slice(0, 7)} → {isoFromDay(e.troughDay).slice(0, 7)}
                  {e.recoveredDay ? `; new high ${isoFromDay(e.recoveredDay).slice(0, 7)}` : "; no new high yet"}
                </p>
              </div>
            ))
          ) : (
            <Missing what="Drawdown history" h="h-40" />
          )}
        </div>
      ) : (
        <Missing what="Bitcoin's price history" h="h-40" />
      )}
      <ul className="grid max-w-[110ch] gap-x-8 gap-y-2 text-[clamp(.9rem,1.35vw,1.5rem)] text-muted md:grid-cols-2">
        <li>
          <span className="text-white">Volatile:</span>{" "}
          {r?.btcVol != null ? `bitcoin's price swings about ${Math.round(r.btcVol * 100)}% a year (annualized, last 365 days).` : "bitcoin swings far more than stocks."}
        </li>
        <li>
          <span className="text-white">Right now:</span>{" "}
          {r ? `${pct(r.fromAthNow, 0)} from its all-time high${r.lastYear != null ? `; ${pct(r.lastYear, 0)} over the last year` : ""}.` : "n/a"}
        </li>
        <li>
          <span className="text-white">No guarantees:</span> the past, good or bad, doesn&apos;t predict the future. {r ? `We only have data from ${r.firstIso.slice(0, 4)}.` : ""}
        </li>
        <li>
          <span className="text-white">You can lose it all:</span> lose your keys, get scammed, or pick the wrong day to sell. Only
          risk what you can leave alone for years. Taxes apply when you sell.
        </li>
      </ul>
      <p className="text-[clamp(1rem,1.7vw,1.9rem)] text-white">
        This is education, not <span className="text-btc">financial advice</span>. Talk to someone qualified before you invest.
      </p>
    </div>
  );
}

export type { ReactNode };
