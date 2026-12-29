import { describe, expect, it } from "vitest";
import { acct, balanceSeries, buildFlowGraph, buildMovements, classifyChainTx, FEES_NODE, flowTotals, matchExchangeMoves, exchangeMovement, type AccountInfo } from "./flows";
import type { ChainTx, ExchangeAccount } from "./types";

const DAY = 86_400;
const TODAY = 20_000; // a day number
const T = (day: number, h = 12) => day * DAY + h * 3600;
const owners = new Map([
  ["bc1qhot1", "hot"],
  ["bc1qhot2", "hot"],
  ["bc1qcold", "cold"],
]);
const owner = (a: string) => owners.get(a);
const tx = (txid: string, day: number | null, fee: number, vin: [string | null, number][], vout: [string | null, number][]): ChainTx => ({ txid, time: day === null ? null : T(day), height: null, fee, vin, vout });

describe("classifyChainTx", () => {
  it("receive: external coins into a wallet", () => {
    const m = classifyChainTx(tx("r", 100, 200, [["1Someone", 60_000]], [["bc1qhot1", 50_000], ["1SomeoneChange", 9_800]]), owner, TODAY)!;
    expect(m.kind).toBe("receive");
    expect(m.deltas).toEqual({ hot: 50_000 });
    expect(m.externalIn).toBe(50_000);
    expect(m.fee).toBe(0); // the sender paid it
    expect(m.links).toEqual([{ from: "src:External (unlabeled)", to: acct("hot"), sats: 50_000 }]);
  });

  it("send with change: only the external output and the fee leave", () => {
    const m = classifyChainTx(tx("s", 101, 300, [["bc1qhot1", 50_000]], [["1Shop", 20_000], ["bc1qhot2", 29_700]]), owner, TODAY)!;
    expect(m.kind).toBe("send");
    expect(m.deltas).toEqual({ hot: -20_300 });
    expect(m.externalOut).toBe(20_000);
    expect(m.fee).toBe(300);
    expect(m.internal).toBe(0); // change within the same wallet isn't a move
    expect(m.links).toContainEqual({ from: acct("hot"), to: FEES_NODE, sats: 300 });
    expect(m.links).toContainEqual({ from: acct("hot"), to: "dst:External (unlabeled)", sats: 20_000 });
  });

  it("internal: hot -> cold is a move, not income or spending", () => {
    const m = classifyChainTx(tx("i", 102, 500, [["bc1qhot2", 29_700]], [["bc1qcold", 29_200]]), owner, TODAY)!;
    expect(m.kind).toBe("internal");
    expect(m.autoLabel).toBe("transfer");
    expect(m.deltas).toEqual({ hot: -29_700, cold: 29_200 });
    expect(m.externalIn + m.externalOut).toBe(0);
    expect(m.internal).toBe(29_200);
    expect(m.links).toEqual([
      { from: acct("hot"), to: FEES_NODE, sats: 500 },
      { from: acct("hot"), to: acct("cold"), sats: 29_200 },
    ]);
  });

  it("consolidation inside one wallet only costs the fee", () => {
    const m = classifyChainTx(tx("c", 103, 400, [["bc1qhot1", 1000], ["bc1qhot2", 2000]], [["bc1qhot1", 2600]]), owner, TODAY)!;
    expect(m.kind).toBe("self");
    expect(m.deltas).toEqual({ hot: -400 });
    expect(m.links).toEqual([{ from: acct("hot"), to: FEES_NODE, sats: 400 }]);
  });

  it("two own input wallets share outputs and fee in proportion", () => {
    const m = classifyChainTx(tx("p", 104, 1000, [["bc1qhot1", 30_000], ["bc1qcold", 10_000]], [["1Shop", 39_000]]), owner, TODAY)!;
    expect(m.links).toContainEqual({ from: acct("hot"), to: "dst:External (unlabeled)", sats: 29_250 });
    expect(m.links).toContainEqual({ from: acct("cold"), to: "dst:External (unlabeled)", sats: 9_750 });
    expect(m.links).toContainEqual({ from: acct("hot"), to: FEES_NODE, sats: 750 });
    expect(m.links).toContainEqual({ from: acct("cold"), to: FEES_NODE, sats: 250 });
  });

  it("mixed inputs (coinjoin): only the user's net counts", () => {
    // user puts in 100k, gets 99k back; fee 1000 split by input share (half)
    const m = classifyChainTx(tx("cj", 105, 1000, [["bc1qhot1", 100_000], ["1Other", 100_000]], [["bc1qhot2", 99_000], ["1Other2", 100_000]]), owner, TODAY)!;
    expect(m.kind).toBe("mixed");
    expect(m.fee).toBe(500);
    expect(m.externalOut).toBe(500); // 100k in - 99k back - 500 fee share
    expect(m.deltas).toEqual({ hot: -1000 });
  });

  it("unrelated and unconfirmed transactions", () => {
    expect(classifyChainTx(tx("x", 1, 1, [["1A", 5]], [["1B", 4]]), owner, TODAY)).toBeNull();
    expect(classifyChainTx(tx("u", null, 0, [["1A", 5000]], [["bc1qcold", 5000]]), owner, TODAY)!.day).toBe(TODAY);
  });
});

const kraken = (entries: ExchangeAccount["entries"]): ExchangeAccount => ({ id: "kr", name: "Kraken", source: "kraken-csv", entries, balanceSats: null, importedAt: "" });

describe("exchange matching", () => {
  it("a withdrawal that lands in a watched wallet is an internal move (by amount and time)", () => {
    const ex = kraken([
      { id: "buy1", time: T(99), kind: "buy", sats: 100_000, feeSats: 0, usd: 50 },
      { id: "w1", time: T(100, 10), kind: "withdrawal", sats: -50_500, feeSats: 500, usd: null },
    ]);
    const chain = [classifyChainTx(tx("r", 100, 200, [["3KrakenHot", 900_000]], [["bc1qcold", 50_000], ["3KrakenHot", 849_800]]), owner, TODAY)!];
    const exMoves = ex.entries.map((e) => exchangeMovement(ex, e, TODAY));
    expect(matchExchangeMoves(chain, exMoves)).toBe(1);
    expect(chain[0].links).toEqual([{ from: acct("kr"), to: acct("cold"), sats: 50_000 }]);
    expect(chain[0].externalIn).toBe(0);
    expect(exMoves[1].links).toEqual([{ from: acct("kr"), to: FEES_NODE, sats: 500 }]);
    expect(exMoves[1].matchedWith).toBe("r");
  });

  it("a send to a tracked exchange is a move; a withdrawal outside the window is not matched", () => {
    const chain = [classifyChainTx(tx("s", 100, 300, [["bc1qhot1", 80_000]], [["3KrakenDeposit", 70_000], ["bc1qhot2", 9_700]]), owner, TODAY)!];
    const ex = kraken([
      { id: "d1", time: T(100, 14), kind: "deposit", sats: 70_000, feeSats: 0, usd: null },
      { id: "w9", time: T(150), kind: "withdrawal", sats: -70_000, feeSats: 0, usd: null },
    ]);
    const exMoves = ex.entries.map((e) => exchangeMovement(ex, e, TODAY));
    expect(matchExchangeMoves(chain, exMoves)).toBe(1);
    expect(chain[0].links).toContainEqual({ from: acct("hot"), to: acct("kr"), sats: 70_000 });
    expect(chain[0].externalOut).toBe(0);
    expect(chain[0].autoLabel).toBe("transfer");
    expect(exMoves[1].matchedWith).toBeUndefined();
  });

  it("matches by txid when the exchange reports it, whatever the amount", () => {
    const chain = [classifyChainTx(tx("abc", 100, 0, [["1X", 10_000]], [["bc1qcold", 10_000]]), owner, TODAY)!];
    const ex = kraken([{ id: "w", time: T(90), kind: "withdrawal", sats: -12_345, feeSats: 0, usd: null, txid: "abc" }]);
    const exMoves = ex.entries.map((e) => exchangeMovement(ex, e, TODAY));
    expect(matchExchangeMoves(chain, exMoves)).toBe(1);
  });
});

describe("buildMovements, graph, balances, totals", () => {
  const txs = [
    tx("r1", 100, 200, [["1Employer", 1_000_000]], [["bc1qhot1", 600_000]]),
    tx("i1", 110, 500, [["bc1qhot1", 600_000]], [["bc1qcold", 400_000], ["bc1qhot2", 199_500]]),
    tx("s1", 120, 300, [["bc1qhot2", 199_500]], [["1Grocer", 100_000], ["bc1qhot1", 99_200]]),
    tx("i2", 130, 200, [["bc1qcold", 400_000]], [["bc1qhot1", 50_000], ["bc1qcold", 349_800]]), // cold -> hot (nets with hot -> cold)
  ];
  const labels = { r1: "income" as const, s1: "spending" as const };
  const movements = buildMovements({ owners, txs, exchanges: [], labels, today: TODAY });
  const accounts: AccountInfo[] = [
    { id: "hot", name: "Hot", kind: "wallet", balance: 99_200 + 50_000, truncated: false },
    { id: "cold", name: "Cold", kind: "wallet", balance: 349_800, truncated: false },
  ];
  const all = { fromDay: null, toDay: null, accounts: null };

  it("labels rename the external groups", () => {
    const g = buildFlowGraph(movements, accounts, all);
    expect(g.links).toContainEqual({ from: "src:Income", to: acct("hot"), sats: 600_000, internal: false });
    expect(g.links).toContainEqual({ from: acct("hot"), to: "dst:Spending", sats: 100_000, internal: false });
    // hot -> cold 400k and cold -> hot 50k net to hot -> cold 350k
    expect(g.links).toContainEqual({ from: acct("hot"), to: acct("cold"), sats: 350_000, internal: true });
    expect(g.links.some((l) => l.from === acct("cold") && l.to === acct("hot"))).toBe(false);
    expect(g.nodes.map((n) => n.kind)).toEqual(["source", "account", "account", "destination", "fees"]);
  });

  it("filtering one wallet folds the other into 'Your other accounts'", () => {
    const g = buildFlowGraph(movements, accounts, { ...all, accounts: new Set(["cold"]) });
    expect(g.links).toContainEqual({ from: "src:Your other accounts", to: acct("cold"), sats: 400_000, internal: false });
    expect(g.links).toContainEqual({ from: acct("cold"), to: "dst:Your other accounts", sats: 50_000, internal: false });
  });

  it("balance over time is computed backward from today's balances", () => {
    const s = balanceSeries(movements, accounts, null, TODAY);
    expect(s[0]).toEqual({ day: 99, sats: 0 });
    expect(s.find((p) => p.day === 100)!.sats).toBe(600_000);
    expect(s.find((p) => p.day === 110)!.sats).toBe(599_500);
    expect(s.find((p) => p.day === 120)!.sats).toBe(499_200);
    expect(s[s.length - 1]).toEqual({ day: TODAY, sats: 499_000 });
    const cold = balanceSeries(movements, accounts, new Set(["cold"]), TODAY);
    expect(cold.find((p) => p.day === 115)!.sats).toBe(400_000);
  });

  it("totals: income, spending, internal and fees, valued at that day's close", () => {
    const t = flowTotals(movements, all, () => 100_000);
    expect(t.inflows["Income"]).toEqual({ sats: 600_000, usd: 600 });
    expect(t.outflows["Spending"]).toEqual({ sats: 100_000, usd: 100 });
    expect(t.internal.sats).toBe(450_000);
    expect(t.fees.sats).toBe(1000);
    const window = flowTotals(movements, { ...all, fromDay: 115, toDay: 125 }, () => 100_000);
    expect(window.count).toBe(1);
  });

  it("exchange buys keep the exchange's dollar amount", () => {
    const ex = kraken([{ id: "b", time: T(50), kind: "buy", sats: 200_000, feeSats: 0, usd: 123.45 }]);
    const ms = buildMovements({ owners, txs: [], exchanges: [ex], labels: {}, today: TODAY });
    const t = flowTotals(ms, all, () => 1);
    expect(t.inflows["Bought with dollars"].usd).toBeCloseTo(123.45);
  });
});

describe("bank nodes (signed-in timeline matches)", () => {
  it("a buy paid from a matched bank account comes from that bank's node; a sell goes to it", async () => {
    const { bankNode } = await import("./flows");
    const ex = {
      id: "x1",
      name: "Kraken",
      source: "kraken-csv" as const,
      balanceSats: null,
      importedAt: "2025-01-01T00:00:00Z",
      entries: [
        { id: "b1", time: 1_735_000_000, kind: "buy" as const, sats: 100_000, feeSats: 0, usd: 100 },
        { id: "s1", time: 1_735_100_000, kind: "sell" as const, sats: -50_000, feeSats: 0, usd: 60 },
        { id: "b2", time: 1_735_200_000, kind: "buy" as const, sats: 10_000, feeSats: 0, usd: 10 },
      ],
    };
    const ms = buildMovements({
      owners: new Map(),
      txs: [],
      exchanges: [ex],
      labels: {},
      today: 20_200,
      bankFlows: { "ex:x1:b1": { bank: "Chase ••1234", direction: "in" }, "ex:x1:s1": { bank: "Chase ••1234", direction: "out" } },
    });
    const by = (k: string) => ms.find((m) => m.key === k)!;
    expect(by("ex:x1:b1").links[0].from).toBe(bankNode("src", "Chase ••1234"));
    expect(by("ex:x1:s1").links[0].to).toBe(bankNode("dst", "Chase ••1234"));
    expect(by("ex:x1:b2").links[0].from.startsWith("src:Bank")).toBe(false);
    const graph = buildFlowGraph(ms, [{ id: "x1", name: "Kraken", kind: "exchange", balance: 60_000, truncated: false }], { fromDay: null, toDay: null, accounts: null });
    expect(graph.nodes.find((n) => n.key === bankNode("src", "Chase ••1234"))).toMatchObject({ name: "Bank · Chase ••1234", kind: "source" });
  });
});
