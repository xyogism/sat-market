import { describe, expect, it } from "vitest";
import { browserChainApi, publicBrowserChainApi, testBrowserSource } from "./browserApi";

const ADDR = "bc1qexample";
const fakeNode = (calls: string[] = []) =>
  (async (url: string) => {
    calls.push(url);
    const path = url.replace("https://my.node/api", "");
    if (path === "/blocks/tip/height") return new Response("915000");
    if (path.startsWith("/address/") && !path.includes("/txs"))
      return Response.json({ chain_stats: { funded_txo_count: 1, funded_txo_sum: 50_000, spent_txo_count: 0, spent_txo_sum: 0, tx_count: 1 }, mempool_stats: { funded_txo_count: 0, funded_txo_sum: 0, spent_txo_count: 0, spent_txo_sum: 0, tx_count: 0 } });
    if (path === `/address/${ADDR}/txs`)
      return Response.json([{ txid: "a".repeat(64), fee: 100, status: { confirmed: true, block_height: 1, block_time: 1_700_000_000 }, vin: [{ is_coinbase: true }], vout: [{ scriptpubkey_address: ADDR, value: 50_000 }] }]);
    return new Response("nope", { status: 404 });
  }) as unknown as typeof fetch;

describe("query from my browser", () => {
  it("scans through the user's own server with direct requests (nothing goes to Sat Market)", async () => {
    const calls: string[] = [];
    const api = browserChainApi("https://my.node/api", undefined, fakeNode(calls));
    const s = await api.stats([ADDR]);
    expect(s.stats[ADDR].funded).toBe(50_000);
    const t = await api.txs(ADDR, 10);
    expect(t.txs).toHaveLength(1);
    expect(t.complete).toBe(true);
    expect(calls.every((c) => c.startsWith("https://my.node/api/"))).toBe(true);
  });
  it("test connection: tip height + sample address; explains a CORS / network failure", async () => {
    expect(await testBrowserSource("https://my.node/api", fakeNode())).toMatchObject({ ok: true, tipHeight: 915000, sampleOk: true });
    const down = (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    const r = await testBrowserSource("https://my.node/api", down);
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/CORS/);
  });
  it("public fallback from the browser: mempool.space rate limits, blockstream answers (and is tried first next time)", async () => {
    const calls: string[] = [];
    const fake = (async (url: string) => {
      calls.push(url);
      if (url.startsWith("https://mempool.space")) return new Response("slow down", { status: 429 });
      return Response.json({ chain_stats: { funded_txo_count: 1, funded_txo_sum: 7_000, spent_txo_count: 0, spent_txo_sum: 0, tx_count: 1 }, mempool_stats: { funded_txo_count: 0, funded_txo_sum: 0, spent_txo_count: 0, spent_txo_sum: 0, tx_count: 0 } });
    }) as unknown as typeof fetch;
    const api = publicBrowserChainApi(undefined, fake);
    const s = await api.stats(["bc1qaaa", "bc1qbbb"]);
    expect(s.stats["bc1qaaa"].funded).toBe(7_000);
    expect(s.errors).toEqual({});
    expect(calls.filter((c) => c.startsWith("https://mempool.space"))).toHaveLength(2); // each concurrent lookup tried it once
    await api.stats(["bc1qccc"]);
    expect(calls[calls.length - 1]).toMatch(/^https:\/\/blockstream\.info\/api\/address\/bc1qccc/);
    expect(calls.filter((c) => c.includes("bc1qccc"))).toHaveLength(1);
  });
  it("public fallback: both down -> one clear error naming the hosts", async () => {
    const down = (async () => new Response("no", { status: 503 })) as unknown as typeof fetch;
    const r = await publicBrowserChainApi(undefined, down).stats(["bc1qaaa"]);
    expect(r.errors["bc1qaaa"]).toMatch(/No public chain server answered your browser \(mempool\.space, blockstream\.info\)/);
  });
});
