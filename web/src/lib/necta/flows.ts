/**
 * The flow model behind the NECTA Map: every on-chain transaction of the
 * watched wallets and every exchange entry becomes a Movement (per-account
 * balance changes plus the links of the flow diagram); movements roll up
 * into a flow graph, balances over time and budget totals.
 *
 * Classification of an on-chain transaction, from which inputs and outputs
 * belong to the user's wallets ("own") and which don't ("external"):
 *
 *   no own inputs                     receive: external source -> wallet(s)
 *   own inputs only, no external out  internal: wallet -> wallet (or a
 *                                     consolidation inside one wallet); only
 *                                     the miner fee leaves
 *   own inputs only, external outs    send: wallet -> external destination,
 *                                     wallet -> fees; change stays put
 *   own AND external inputs           mixed (coinjoin, payjoin): only the
 *                                     user's net counts, fee shared by input
 *
 * With several own input wallets, outputs are attributed in proportion to
 * what each wallet put in. Moves between the user's accounts are INTERNAL:
 * never income or spending. That includes exchange withdrawals that land in
 * a watched wallet and wallet sends that land on a tracked exchange, matched
 * by txid, or by amount and time (see matchExchangeMoves).
 *
 * Where external money came from or went to is named by the movement's
 * label (income, spending, exchange buy...), set by the user or automatic.
 * Pure TypeScript, tested in flows.test.ts.
 */
import { type ChainTx, type ExchangeAccount, type ExchangeEntryKind, isFiatKind, type LabelId } from "./types";

export const SATS = 100_000_000;
export const DAY_SECONDS = 86_400;

export type MovementKind = "receive" | "send" | "internal" | "self" | "mixed" | ExchangeEntryKind;

/** Node keys: "acct:<id>" (the user's wallets and exchanges), "src:<group>" (where money came from), "dst:<group>" (where it went). */
export type NodeKey = string;

export interface Link {
  from: NodeKey;
  to: NodeKey;
  sats: number;
}

export interface Movement {
  /** txid for on-chain, "ex:<account>:<entry>" for exchange entries. */
  key: string;
  source: "chain" | "exchange";
  txid?: string;
  /** Unix seconds; null = unconfirmed (counted today). */
  time: number | null;
  day: number;
  kind: MovementKind;
  /** Change of each own account's balance (sats). */
  deltas: Record<string, number>;
  /** Sats that came in from outside / went out to outside (fees excluded). */
  externalIn: number;
  externalOut: number;
  /** Fee the user paid (sats): the miner fee on-chain, the BTC fee on an exchange. */
  fee: number;
  /** Sats moved between the user's own accounts. */
  internal: number;
  /** USD the exchange reported (buys, sells); null = value it at that day's close. */
  usd: number | null;
  /** The user's label, else the automatic one. */
  label: LabelId | null;
  autoLabel: LabelId | null;
  links: Link[];
  /** External counterparties: addresses on-chain (first few). */
  counterparties: string[];
  /** Key of the movement on the other side of an internal move (exchange <-> wallet). */
  matchedWith?: string;
  /** On-chain sends: the outputs to addresses that aren't the user's ([address, sats]). */
  extOutputs?: [string | null, number][];
  note?: string;
}

export interface AccountInfo {
  id: string;
  name: string;
  kind: "wallet" | "exchange";
  /** Balance today, sats. */
  balance: number;
  /** Some history is missing (address with more transactions than fetched). */
  truncated: boolean;
}

/** Group names for external money, by label. */
export const SOURCE_GROUPS: Record<LabelId | "none", string> = {
  income: "Income",
  buy: "Bought with dollars",
  sell: "External (unlabeled)",
  spending: "External (unlabeled)",
  gift: "Gifts received",
  transfer: "Your untracked accounts",
  reward: "Rewards & mining",
  loan: "Loans",
  other: "Other sources",
  none: "External (unlabeled)",
};
export const DEST_GROUPS: Record<LabelId | "none", string> = {
  income: "External (unlabeled)",
  buy: "External (unlabeled)",
  sell: "Sold for dollars",
  spending: "Spending",
  gift: "Gifts sent",
  transfer: "Your untracked accounts",
  reward: "External (unlabeled)",
  loan: "Loans",
  other: "Other destinations",
  none: "External (unlabeled)",
};
export const FEES_NODE = "dst:Fees";
export const acct = (id: string) => `acct:${id}`;
const src = (label: LabelId | null) => `src:${SOURCE_GROUPS[label ?? "none"]}`;
const dst = (label: LabelId | null) => `dst:${DEST_GROUPS[label ?? "none"]}`;

const dayOf = (time: number | null, today: number) => (time === null ? today : Math.floor(time / DAY_SECONDS));

/** Split `total` sats across keys in proportion to `weights` (integer sats, remainder to the largest). */
function apportion(total: number, weights: Record<string, number>): Record<string, number> {
  const keys = Object.keys(weights).filter((k) => weights[k] > 0);
  const sum = keys.reduce((s, k) => s + weights[k], 0);
  const out: Record<string, number> = {};
  if (sum <= 0 || total === 0) return out;
  let given = 0;
  for (const k of keys) {
    out[k] = Math.floor((total * weights[k]) / sum);
    given += out[k];
  }
  const biggest = keys.reduce((a, b) => (weights[b] > weights[a] ? b : a));
  out[biggest] += total - given;
  return out;
}

/** Classify one on-chain transaction for the given address -> wallet ownership. */
export function classifyChainTx(tx: ChainTx, owner: (address: string) => string | undefined, today: number): Movement | null {
  const ownIn: Record<string, number> = {};
  const ownOut: Record<string, number> = {};
  let extIn = 0;
  let extOut = 0;
  const extOutputs: [string | null, number][] = [];
  const extInputs: string[] = [];
  for (const [a, v] of tx.vin) {
    const w = a ? owner(a) : undefined;
    if (w) ownIn[w] = (ownIn[w] ?? 0) + v;
    else {
      extIn += v;
      if (a) extInputs.push(a);
    }
  }
  for (const [a, v] of tx.vout) {
    const w = a ? owner(a) : undefined;
    if (w) ownOut[w] = (ownOut[w] ?? 0) + v;
    else {
      extOut += v;
      extOutputs.push([a, v]);
    }
  }
  const totalOwnIn = Object.values(ownIn).reduce((s, v) => s + v, 0);
  const totalOwnOut = Object.values(ownOut).reduce((s, v) => s + v, 0);
  if (totalOwnIn === 0 && totalOwnOut === 0) return null;

  const deltas: Record<string, number> = {};
  for (const w of new Set([...Object.keys(ownIn), ...Object.keys(ownOut)])) deltas[w] = (ownOut[w] ?? 0) - (ownIn[w] ?? 0);
  const base = {
    key: tx.txid,
    source: "chain" as const,
    txid: tx.txid,
    time: tx.time,
    day: dayOf(tx.time, today),
    deltas,
    usd: null,
    label: null,
    autoLabel: null as LabelId | null,
  };
  const links: Link[] = [];

  if (totalOwnIn === 0) {
    // Receive: someone else's coins (or a coinbase) paid the user's wallets.
    for (const [w, v] of Object.entries(ownOut)) links.push({ from: src(null), to: acct(w), sats: v });
    return {
      ...base,
      kind: "receive",
      externalIn: totalOwnOut,
      externalOut: 0,
      fee: 0,
      internal: 0,
      links,
      counterparties: tx.coinbase ? ["coinbase (newly mined)"] : [...new Set(extInputs)].slice(0, 3),
    };
  }

  if (extIn === 0) {
    // All inputs are the user's: the whole fee is theirs.
    const fee = tx.fee;
    const shares = (amount: number) => apportion(amount, ownIn);
    for (const [wi, f] of Object.entries(shares(fee))) if (f > 0) links.push({ from: acct(wi), to: FEES_NODE, sats: f });
    let internal = 0;
    for (const [wo, v] of Object.entries(ownOut)) {
      for (const [wi, part] of Object.entries(shares(v))) {
        if (wi !== wo && part > 0) {
          links.push({ from: acct(wi), to: acct(wo), sats: part });
          internal += part;
        }
      }
    }
    if (extOut === 0) {
      const wallets = new Set([...Object.keys(ownIn), ...Object.keys(ownOut)]);
      return { ...base, kind: wallets.size > 1 ? "internal" : "self", autoLabel: "transfer", externalIn: 0, externalOut: 0, fee, internal, links, counterparties: [] };
    }
    for (const [wi, part] of Object.entries(shares(extOut))) if (part > 0) links.push({ from: acct(wi), to: dst(null), sats: part });
    return {
      ...base,
      kind: "send",
      externalIn: 0,
      externalOut: extOut,
      fee,
      internal,
      links,
      counterparties: extOutputs.map(([a]) => a ?? "(non-standard output)").slice(0, 3),
      extOutputs,
    };
  }

  // Mixed inputs (coinjoin / payjoin): the user's net, with the fee shared by input value.
  const totalIn = totalOwnIn + extIn;
  const fee = Math.round((tx.fee * totalOwnIn) / totalIn);
  const net = totalOwnOut - totalOwnIn + fee; // > 0: more came in than the user put in (before the fee)
  if (fee > 0) for (const [wi, f] of Object.entries(apportion(fee, ownIn))) if (f > 0) links.push({ from: acct(wi), to: FEES_NODE, sats: f });
  if (net > 0) {
    for (const [wo, part] of Object.entries(apportion(net, ownOut))) if (part > 0) links.push({ from: src(null), to: acct(wo), sats: part });
  } else if (net < 0) {
    for (const [wi, part] of Object.entries(apportion(-net, ownIn))) if (part > 0) links.push({ from: acct(wi), to: dst(null), sats: part });
  }
  return {
    ...base,
    kind: "mixed",
    externalIn: Math.max(net, 0),
    externalOut: Math.max(-net, 0),
    fee,
    internal: 0,
    links,
    counterparties: [],
  };
}

/** One exchange entry -> a movement on that exchange account. */
export function exchangeMovement(account: ExchangeAccount, e: ExchangeAccount["entries"][number], today: number): Movement {
  const a = acct(account.id);
  const fee = Math.max(e.feeSats, 0);
  const links: Link[] = [];
  let externalIn = 0;
  let externalOut = 0;
  let autoLabel: LabelId | null = null;
  if (e.kind === "buy") autoLabel = "buy";
  else if (e.kind === "sell") autoLabel = "sell";
  else if (e.kind === "reward") autoLabel = "reward";
  else if (e.kind === "transfer") autoLabel = "transfer";
  if (e.kind === "fee") {
    links.push({ from: a, to: FEES_NODE, sats: Math.abs(e.sats) });
  } else if (e.sats + fee > 0) {
    externalIn = e.sats + fee; // gross amount in; the fee leaves again
    links.push({ from: src(autoLabel), to: a, sats: externalIn });
    if (fee > 0) links.push({ from: a, to: FEES_NODE, sats: fee });
  } else {
    externalOut = -e.sats - fee;
    if (externalOut > 0) links.push({ from: a, to: dst(autoLabel), sats: externalOut });
    if (fee > 0) links.push({ from: a, to: FEES_NODE, sats: fee });
  }
  return {
    key: `ex:${account.id}:${e.id}`,
    source: "exchange",
    txid: e.txid,
    time: e.time,
    day: dayOf(e.time, today),
    kind: e.kind,
    deltas: { [account.id]: e.sats },
    externalIn,
    externalOut,
    fee: e.kind === "fee" ? Math.abs(e.sats) : fee,
    internal: 0,
    usd: e.usd,
    label: null,
    autoLabel,
    links,
    counterparties: [],
    note: e.note,
  };
}

/** Withdrawals/deposits within this window (seconds) of the on-chain transaction can match by amount. */
const MATCH_BEFORE = 6 * 3600;
const MATCH_AFTER = 4 * DAY_SECONDS;
const tolerance = (sats: number) => Math.max(1000, Math.round(sats * 0.002));

/**
 * Exchange withdrawals that land in a watched wallet, and wallet sends that
 * land on a tracked exchange, become internal moves (exchange -> wallet,
 * wallet -> exchange) instead of spending + income. Matched by txid when the
 * exchange reports it, else by amount (within max(1,000 sats, 0.2%)) and
 * time (the chain transaction from 6 h before to 4 days after the exchange
 * entry for withdrawals, the reverse for deposits). Mutates the movements.
 */
export function matchExchangeMoves(chain: Movement[], exchange: Movement[]): number {
  let matched = 0;
  const taken = new Set<string>();
  const t = (m: Movement) => m.time ?? Date.now() / 1000;
  for (const ex of exchange) {
    const exAcct = Object.keys(ex.deltas)[0];
    if (ex.kind === "withdrawal" || (ex.kind === "transfer" && ex.externalOut > 0)) {
      const amount = ex.externalOut;
      const candidates = chain.filter((c) => !taken.has(c.key) && c.externalIn > 0 && (c.kind === "receive" || c.kind === "mixed"));
      const byTxid = ex.txid ? candidates.find((c) => c.txid === ex.txid) : undefined;
      const best =
        byTxid ??
        candidates
          .filter((c) => Math.abs(c.externalIn - amount) <= tolerance(amount) && t(c) >= t(ex) - MATCH_BEFORE && t(c) <= t(ex) + MATCH_AFTER)
          .sort((a, b) => Math.abs(t(a) - t(ex)) - Math.abs(t(b) - t(ex)))[0];
      if (!best) continue;
      // Exchange -> wallet: replace the wallet's "external source" links with the exchange account.
      best.links = best.links.map((l) => (l.from.startsWith("src:") ? { ...l, from: acct(exAcct) } : l));
      best.internal += best.externalIn;
      best.externalIn = 0;
      best.autoLabel = "transfer";
      best.matchedWith = ex.key;
      ex.links = ex.links.filter((l) => l.to === FEES_NODE);
      ex.internal = ex.externalOut;
      ex.externalOut = 0;
      ex.autoLabel = "transfer";
      ex.matchedWith = best.key;
      taken.add(best.key);
      matched++;
    } else if (ex.kind === "deposit" || (ex.kind === "transfer" && ex.externalIn > 0)) {
      const amount = ex.externalIn;
      const candidates = chain.filter((c) => !taken.has(c.key) && c.externalOut > 0 && c.kind === "send");
      const fits = (c: Movement) => (c.extOutputs ?? []).some(([, v]) => Math.abs(v - amount) <= tolerance(amount));
      const byTxid = ex.txid ? candidates.find((c) => c.txid === ex.txid) : undefined;
      const best =
        byTxid ??
        candidates
          .filter((c) => fits(c) && t(c) <= t(ex) + MATCH_BEFORE && t(c) >= t(ex) - MATCH_AFTER)
          .sort((a, b) => Math.abs(t(a) - t(ex)) - Math.abs(t(b) - t(ex)))[0];
      if (!best) continue;
      const outs = best.extOutputs ?? [];
      const out = outs.find(([, v]) => Math.abs(v - amount) <= tolerance(amount));
      const moved = Math.min(out ? out[1] : amount, best.externalOut);
      // Wallet -> exchange: move `moved` sats of the "external destination" links onto the exchange.
      const dstLinks = best.links.filter((l) => l.to.startsWith("dst:") && l.to !== FEES_NODE);
      const dstTotal = dstLinks.reduce((s, l) => s + l.sats, 0);
      const rest: Link[] = best.links.filter((l) => !dstLinks.includes(l));
      for (const l of dstLinks) {
        const part = dstTotal > 0 ? Math.round((l.sats * moved) / dstTotal) : 0;
        if (part > 0) rest.push({ from: l.from, to: acct(exAcct), sats: part });
        if (l.sats - part > 0) rest.push({ ...l, sats: l.sats - part });
      }
      best.links = rest;
      best.internal += moved;
      best.externalOut -= moved;
      if (best.externalOut <= 0) best.autoLabel = "transfer";
      best.matchedWith = ex.key;
      ex.links = ex.links.filter((l) => l.to === FEES_NODE);
      ex.internal = ex.externalIn;
      ex.externalIn = 0;
      ex.autoLabel = "transfer";
      ex.matchedWith = best.key;
      taken.add(best.key);
      matched++;
    }
  }
  return matched;
}

/** Re-name external links by label (user label first, then the automatic one). */
function applyLabel(m: Movement, label: LabelId | null) {
  m.label = label ?? m.autoLabel;
  const l = m.label;
  m.links = m.links.map((k) => {
    if (k.from.startsWith("src:")) return { ...k, from: src(l) };
    if (k.to.startsWith("dst:") && k.to !== FEES_NODE) return { ...k, to: dst(l) };
    return k;
  });
}

export interface FlowInput {
  /** address -> wallet id */
  owners: Map<string, string>;
  txs: Iterable<ChainTx>;
  exchanges: ExchangeAccount[];
  labels: Record<string, LabelId>;
  today: number;
  /**
   * Optional (unused by the public demo): exchange buys paid from / sells paid out to a bank account,
   * from the unified timeline's transfer matching ("ex:<account>:<entry>" ->
   * bank account name). Those dollars then come from / go to a "Bank · <name>"
   * node instead of the generic "Bought" / "Sold" groups.
   */
  bankFlows?: Record<string, { bank: string; direction: "in" | "out" }>;
}

/** The flow-diagram node of a bank account (signed-in NECTA Map). */
export const bankNode = (side: "src" | "dst", bank: string) => `${side}:Bank · ${bank}`;

/** Every movement, newest first, with matching and labels applied. */
export function buildMovements(input: FlowInput): Movement[] {
  const owner = (a: string) => input.owners.get(a);
  const chain: Movement[] = [];
  for (const tx of input.txs) {
    const m = classifyChainTx(tx, owner, input.today);
    if (m) chain.push(m);
  }
  const exchange: Movement[] = [];
  // Dollar-only rows (Strike deposits / payouts) have no bitcoin to draw: the buys and sells carry the bank edges (timeline/fiat.ts).
  for (const acc of input.exchanges) for (const e of acc.entries) if (!isFiatKind(e.kind)) exchange.push(exchangeMovement(acc, e, input.today));
  exchange.sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
  matchExchangeMoves(chain, exchange);
  const all = [...chain, ...exchange];
  for (const m of all) applyLabel(m, input.labels[m.key] ?? null);
  if (input.bankFlows) {
    for (const m of exchange) {
      const b = input.bankFlows[m.key];
      if (!b) continue;
      if (b.direction === "in" && (m.label === "buy" || m.label === null)) {
        m.links = m.links.map((k) => (k.from.startsWith("src:") ? { ...k, from: bankNode("src", b.bank) } : k));
      } else if (b.direction === "out" && (m.label === "sell" || m.label === null)) {
        m.links = m.links.map((k) => (k.to.startsWith("dst:") && k.to !== FEES_NODE ? { ...k, to: bankNode("dst", b.bank) } : k));
      }
    }
  }
  return all.sort((a, b) => (b.time ?? Infinity) - (a.time ?? Infinity) || a.key.localeCompare(b.key));
}

export interface FlowFilter {
  fromDay: number | null;
  toDay: number | null;
  /** Accounts to include (null = all). */
  accounts: Set<string> | null;
}

export const inFilter = (m: Movement, f: FlowFilter) =>
  (f.fromDay === null || m.day >= f.fromDay) && (f.toDay === null || m.day <= f.toDay) && (f.accounts === null || Object.keys(m.deltas).some((a) => f.accounts!.has(a)));

/** Net change of the selected accounts' balance in one movement. */
export function netFor(m: Movement, accounts: Set<string> | null): number {
  let n = 0;
  for (const [a, d] of Object.entries(m.deltas)) if (accounts === null || accounts.has(a)) n += d;
  return n;
}

export interface FlowGraph {
  nodes: { key: NodeKey; name: string; kind: "source" | "account" | "destination" | "fees" | "hidden" }[];
  links: (Link & { internal: boolean })[];
  /** Internal links left out of the diagram to keep it acyclic (they're in the table). */
  dropped: Link[];
}

/**
 * The flow diagram for the filtered movements: links summed per pair,
 * accounts outside the filter folded into "Your other accounts", internal
 * moves netted per pair of accounts and cycles broken (smallest link out).
 */
export function buildFlowGraph(movements: Movement[], accounts: AccountInfo[], f: FlowFilter): FlowGraph {
  const sums = new Map<string, number>();
  const shown = (id: string) => f.accounts === null || f.accounts.has(id);
  for (const m of movements) {
    if (!inFilter(m, f)) continue;
    for (const l of m.links) {
      let from = l.from;
      let to = l.to;
      if (from.startsWith("acct:") && !shown(from.slice(5))) from = "src:Your other accounts";
      if (to.startsWith("acct:") && !shown(to.slice(5))) to = "dst:Your other accounts";
      if (from.startsWith("src:") && to.startsWith("dst:")) continue; // between two hidden accounts
      const k = `${from}\u0000${to}`;
      sums.set(k, (sums.get(k) ?? 0) + l.sats);
    }
  }
  // Net internal pairs A->B vs B->A.
  for (const [k, v] of [...sums]) {
    const [from, to] = k.split("\u0000");
    if (!from.startsWith("acct:") || !to.startsWith("acct:")) continue;
    const rk = `${to}\u0000${from}`;
    const r = sums.get(rk);
    if (r === undefined || !sums.has(k)) continue;
    if (v >= r) {
      sums.set(k, v - r);
      sums.delete(rk);
    } else {
      sums.set(rk, r - v);
      sums.delete(k);
    }
  }
  let links = [...sums].filter(([, v]) => v > 0).map(([k, sats]) => {
    const [from, to] = k.split("\u0000");
    return { from, to, sats, internal: from.startsWith("acct:") && to.startsWith("acct:") };
  });
  // Break remaining cycles among accounts.
  const dropped: Link[] = [];
  for (;;) {
    const cycle = findCycle(links.filter((l) => l.internal));
    if (!cycle) break;
    const smallest = cycle.reduce((a, b) => (b.sats < a.sats ? b : a));
    dropped.push(smallest);
    links = links.filter((l) => l !== smallest);
  }
  const used = new Set(links.flatMap((l) => [l.from, l.to]));
  const name = (key: NodeKey) => {
    if (key.startsWith("acct:")) return accounts.find((a) => a.id === key.slice(5))?.name ?? "Account";
    return key.slice(4);
  };
  const kind = (key: NodeKey): FlowGraph["nodes"][number]["kind"] =>
    key.startsWith("acct:") ? "account" : key === FEES_NODE ? "fees" : key.endsWith("Your other accounts") ? "hidden" : key.startsWith("src:") ? "source" : "destination";
  const order = (key: NodeKey) => (key.startsWith("src:") ? 0 : key.startsWith("acct:") ? 1 : key === FEES_NODE ? 3 : 2);
  const nodes = [...used].sort((a, b) => order(a) - order(b) || name(a).localeCompare(name(b))).map((key) => ({ key, name: name(key), kind: kind(key) }));
  return { nodes, links, dropped };
}

function findCycle<L extends Link>(links: L[]): L[] | null {
  const out = new Map<string, L[]>();
  for (const l of links) out.set(l.from, [...(out.get(l.from) ?? []), l]);
  const state = new Map<string, 1 | 2>();
  const stack: L[] = [];
  const visit = (n: string): L[] | null => {
    state.set(n, 1);
    for (const l of out.get(n) ?? []) {
      stack.push(l);
      const s = state.get(l.to);
      if (s === 1) {
        const start = stack.findIndex((x) => x.from === l.to);
        return stack.slice(start);
      }
      if (s === undefined) {
        const c = visit(l.to);
        if (c) return c;
      }
      stack.pop();
    }
    state.set(n, 2);
    return null;
  };
  for (const n of out.keys()) {
    if (state.has(n)) continue;
    const c = visit(n);
    if (c) return c;
  }
  return null;
}

export interface BalancePoint {
  day: number;
  sats: number;
}

/**
 * Daily total balance of the selected accounts, from `fromDay` (default:
 * the first movement) to `today`. Computed BACKWARD from today's balances
 * (which the chain server / exchange reports), so it stays right for the
 * covered period even when an address's oldest transactions weren't fetched.
 */
export function balanceSeries(movements: Movement[], accounts: AccountInfo[], selected: Set<string> | null, today: number, fromDay: number | null = null): BalancePoint[] {
  const ids = accounts.filter((a) => selected === null || selected.has(a.id));
  if (ids.length === 0) return [];
  const idSet = new Set(ids.map((a) => a.id));
  const byDay = new Map<number, number>();
  let first = today;
  for (const m of movements) {
    let d = 0;
    for (const [a, v] of Object.entries(m.deltas)) if (idSet.has(a)) d += v;
    if (d === 0 && !Object.keys(m.deltas).some((a) => idSet.has(a))) continue;
    const day = Math.min(m.day, today);
    byDay.set(day, (byDay.get(day) ?? 0) + d);
    if (day < first) first = day;
  }
  const start = fromDay ?? first - 1;
  let bal = ids.reduce((s, a) => s + a.balance, 0);
  const out: BalancePoint[] = [];
  for (let day = today; day >= start; day--) {
    out.push({ day, sats: bal });
    bal -= byDay.get(day) ?? 0;
  }
  return out.reverse();
}

export interface Totals {
  /** By source group (income, bought...), sats and USD at the time. */
  inflows: Record<string, { sats: number; usd: number }>;
  outflows: Record<string, { sats: number; usd: number }>;
  internal: { sats: number; usd: number };
  fees: { sats: number; usd: number };
  count: number;
}

/** Budget totals of the filtered movements. `priceOn(day)` = BTC close in USD, or null. */
export function flowTotals(movements: Movement[], f: FlowFilter, priceOn: (day: number) => number | null): Totals {
  const t: Totals = { inflows: {}, outflows: {}, internal: { sats: 0, usd: 0 }, fees: { sats: 0, usd: 0 }, count: 0 };
  const shown = (key: NodeKey) => key.startsWith("acct:") && (f.accounts === null || f.accounts.has(key.slice(5)));
  for (const m of movements) {
    if (!inFilter(m, f)) continue;
    t.count++;
    const price = priceOn(m.day) ?? 0;
    const usdOf = (sats: number, external: number) => (m.usd !== null && external > 0 ? (m.usd * sats) / external : (sats / SATS) * price);
    for (const l of m.links) {
      if (l.to === FEES_NODE) {
        if (shown(l.from)) {
          t.fees.sats += l.sats;
          t.fees.usd += (l.sats / SATS) * price;
        }
      } else if (l.from.startsWith("src:") && shown(l.to)) {
        const g = l.from.slice(4);
        const e = (t.inflows[g] ??= { sats: 0, usd: 0 });
        e.sats += l.sats;
        e.usd += usdOf(l.sats, m.externalIn);
      } else if (l.to.startsWith("dst:") && shown(l.from)) {
        const g = l.to.slice(4);
        const e = (t.outflows[g] ??= { sats: 0, usd: 0 });
        e.sats += l.sats;
        e.usd += usdOf(l.sats, m.externalOut);
      } else if (shown(l.from) || shown(l.to)) {
        t.internal.sats += l.sats;
        t.internal.usd += (l.sats / SATS) * price;
      }
    }
  }
  return t;
}
