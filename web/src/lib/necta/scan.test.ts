import { describe, expect, it } from "vitest";
import { deriveAddress } from "./derive";
import { type ChainApi, scanWallet } from "./scan";
import type { AddressStats, ChainTx, WatchWallet } from "./types";

const ZPUB = "zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs";
const XPUB44 = "xpub6BosfCnifzxcFwrSzQiqu2DBVTshkCXacvNsWGYJVVhhawA7d4R5WSWGFNbi8Aw6ZRc1brxMyWMzG3DSSSSoekkudhUd9yLb6qx39T9nMdj";
const stats = (txCount: number, funded = 0, spent = 0): AddressStats => ({ txCount, funded, spent, mempoolTxCount: 0, mempoolFunded: 0, mempoolSpent: 0 });

/** A fake chain where `used` addresses have one transaction each. */
function fakeChain(used: Map<string, number>) {
  const looked: string[] = [];
  const api: ChainApi = {
    async stats(addresses) {
      looked.push(...addresses);
      return { stats: Object.fromEntries(addresses.map((a) => [a, used.has(a) ? stats(1, used.get(a)!) : stats(0)])), errors: {} };
    },
    async txs(address) {
      const tx: ChainTx = { txid: `tx-${address}`, time: 1_700_000_000, height: 1, fee: 0, vin: [["1Ext", used.get(address)!]], vout: [[address, used.get(address)!]] };
      return { txs: [tx], complete: true };
    },
  };
  return { api, looked };
}

const wallet = (input: string, gapLimit = 20): WatchWallet => ({ id: "w", name: "Test", input, gapLimit, addedAt: "" });

describe("scanWallet", () => {
  it("follows the gap limit on receive and change", async () => {
    // receive #0 and #25 used (a gap of 24 < 20? no: 25 is past the first 20 unused, so it's NOT found with gap 20)
    const r0 = deriveAddress(ZPUB, [0], 0, "p2wpkh", "mainnet");
    const r15 = deriveAddress(ZPUB, [0], 15, "p2wpkh", "mainnet");
    const r40 = deriveAddress(ZPUB, [0], 40, "p2wpkh", "mainnet");
    const c0 = deriveAddress(ZPUB, [1], 0, "p2wpkh", "mainnet");
    const { api, looked } = fakeChain(new Map([[r0, 1000], [r15, 2000], [r40, 4000], [c0, 500]]));
    const { scan } = await scanWallet(wallet(ZPUB, 20), api);
    // r15 is within 20 of r0, so the scan goes on to index 35 (15 + 20) -> batches 0-19, 20-39; r40 is past the gap.
    expect(scan.addresses.map((a) => [a.branch, a.index])).toEqual([
      ["receive", 0],
      ["receive", 15],
      ["change", 0],
    ]);
    expect(scan.balance).toBe(3500);
    expect(looked).not.toContain(r40);
    expect(looked.filter((a) => a === r0)).toHaveLength(1);
    expect(scan.txids).toHaveLength(3);
  });

  it("a bigger gap limit finds the far address", async () => {
    const r0 = deriveAddress(ZPUB, [0], 0, "p2wpkh", "mainnet");
    const r40 = deriveAddress(ZPUB, [0], 40, "p2wpkh", "mainnet");
    const { api } = fakeChain(new Map([[r0, 1], [r40, 2]]));
    const { scan } = await scanWallet(wallet(ZPUB, 50), api);
    expect(scan.addresses.map((a) => a.index)).toEqual([0, 40]);
  });

  it("auto-detects the script type of a plain xpub", async () => {
    const legacy0 = deriveAddress(XPUB44, [0], 0, "p2pkh", "mainnet");
    const { api } = fakeChain(new Map([[legacy0, 7]]));
    const r = await scanWallet(wallet(XPUB44, 5), api);
    // Patch 54: plus the "checked" marker (every script type was probed; only legacy had activity).
    expect(r.resolvedScripts).toEqual({ [XPUB44]: "p2pkh", [`${XPUB44}#checked`]: "p2pkh" });
    expect(r.scan.addresses[0].address).toBe("1LqBGSKuX5yYUonjxT5qGfpUsXKYYWeabA");
  });

  it("plain addresses and lookup errors", async () => {
    const api: ChainApi = {
      async stats(addresses) {
        return { stats: { [addresses[0]]: stats(2, 5000, 1000) }, errors: { [addresses[1]]: "Lookup failed" } };
      },
      async txs() {
        throw new Error("boom");
      },
    };
    const { scan } = await scanWallet(wallet("1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa\nbc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu"), api);
    expect(scan.balance).toBe(4000);
    expect(scan.truncated).toBe(true);
    expect(scan.errors.join(" ")).toMatch(/failed/);
  });
});

describe("a failed rescan never replaces a scan that worked", () => {
  const good = { walletId: "w", addresses: [{ address: "a", branch: "receive", index: 0, stats: { txCount: 1, funded: 5, spent: 0, mempoolTxCount: 0, mempoolFunded: 0, mempoolSpent: 0 }, truncated: false }], balance: 5, txids: ["t"], truncated: false, scannedAt: "2026-10-01T00:00:00Z", errors: [] };
  it("detects lookup failures and compares", async () => {
    const { hasLookupFailures, isWorseScan } = await import("./scan");
    const failed = { ...good, addresses: [], balance: 0, txids: [], errors: ["3 address lookup(s) failed: The chain server didn't answer."] };
    expect(hasLookupFailures(failed)).toBe(true);
    expect(hasLookupFailures({ ...good, errors: ["No activity found on any address type for this xpub yet; assuming native SegWit (bc1q)."] })).toBe(false);
    expect(isWorseScan(good, failed)).toBe(true);
    expect(isWorseScan(null, failed)).toBe(false);
    expect(isWorseScan(good, good)).toBe(false);
    expect(isWorseScan(good, { ...failed, addresses: good.addresses, txids: ["t", "u"] })).toBe(false); // found at least as much
    expect(isWorseScan(failed, failed)).toBe(false);
  });
});
