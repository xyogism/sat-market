/**
 * Address derivation against the official test vectors:
 *   BIP84 (zpub, native SegWit), BIP49 (upub testnet, nested SegWit),
 *   BIP86 (taproot), and BIP44 (legacy; the BIP has no vectors, so the
 *   account xpub is derived here from the same public test mnemonic and
 *   checked against its widely published value).
 * The mnemonic is the public "abandon ... about" test seed: never a real wallet.
 * @scure/bip39 is a dev dependency used only in this test; the app itself
 * never accepts or handles seeds.
 */
import { HDKey } from "@scure/bip32";
import { mnemonicToSeedSync } from "@scure/bip39";
import { describe, expect, it } from "vitest";
import { descriptorChecksum, parseDescriptor } from "./descriptor";
import { addressType, deriveAddress, deriveRange, KEY_VERSIONS, parseWatchInput } from "./derive";
import { detectSecret } from "./secrets";

const MNEMONIC = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

// BIP84 test vectors (bip-0084.mediawiki)
const BIP84_ZPUB = "zpub6rFR7y4Q2AijBEqTUquhVz398htDFrtymD9xYYfG1m4wAcvPhXNfE3EfH1r1ADqtfSdVCToUG868RvUUkgDKf31mGDtKsAYz2oz2AGutZYs";
// BIP49 test vectors (bip-0049.mediawiki, testnet)
const BIP49_UPUB = "upub5EFU65HtV5TeiSHmZZm7FUffBGy8UKeqp7vw43jYbvZPpoVsgU93oac7Wk3u6moKegAEWtGNF8DehrnHtv21XXEMYRUocHqguyjknFHYfgY";
// BIP86 test vectors (bip-0086.mediawiki)
const BIP86_XPUB = "xpub6BgBgsespWvERF3LHQu6CnqdvfEvtMcQjYrcRzx53QJjSxarj2afYWcLteoGVky7D3UKDP9QyrLprQ3VCECoY49yfdDEHGCtMMj92pReUsQ";
// BIP44 account 0 of the same mnemonic (m/44'/0'/0')
const BIP44_XPUB = "xpub6BosfCnifzxcFwrSzQiqu2DBVTshkCXacvNsWGYJVVhhawA7d4R5WSWGFNbi8Aw6ZRc1brxMyWMzG3DSSSSoekkudhUd9yLb6qx39T9nMdj";

describe("BIP84 (native SegWit, zpub)", () => {
  it("derives the official receive and change addresses", () => {
    expect(deriveAddress(BIP84_ZPUB, [0], 0, "p2wpkh", "mainnet")).toBe("bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu");
    expect(deriveAddress(BIP84_ZPUB, [0], 1, "p2wpkh", "mainnet")).toBe("bc1qnjg0jd8228aq7egyzacy8cys3knf9xvrerkf9g");
    expect(deriveAddress(BIP84_ZPUB, [1], 0, "p2wpkh", "mainnet")).toBe("bc1q8c6fshw2dlwun7ekn9qwf37cu2rn755upcp6el");
  });
  it("the account zpub is m/84'/0'/0' of the test mnemonic", () => {
    const v = KEY_VERSIONS.zpub;
    const root = HDKey.fromMasterSeed(mnemonicToSeedSync(MNEMONIC), { private: v.priv, public: v.pub });
    expect(root.derive("m/84'/0'/0'").publicExtendedKey).toBe(BIP84_ZPUB);
  });
  it("a pasted zpub becomes a native SegWit source with receive + change", () => {
    const r = parseWatchInput(BIP84_ZPUB);
    expect(r.errors).toEqual([]);
    expect(r.sources).toEqual([{ kind: "hd", key: BIP84_ZPUB, script: "p2wpkh", network: "mainnet", branches: [[0], [1]], origin: null, from: "xpub" }]);
  });
});

describe("BIP49 (nested SegWit)", () => {
  it("derives the official testnet address from the upub", () => {
    expect(deriveAddress(BIP49_UPUB, [0], 0, "p2sh-p2wpkh", "testnet")).toBe("2Mww8dCYPUpKHofjgcXcBCEGmniw9CoaiD2");
  });
  it("the upub is m/49'/1'/0' of the test mnemonic; mainnet m/49'/0'/0' gives 37VucY...", () => {
    const seed = mnemonicToSeedSync(MNEMONIC);
    const t = KEY_VERSIONS.upub;
    expect(HDKey.fromMasterSeed(seed, { private: t.priv, public: t.pub }).derive("m/49'/1'/0'").publicExtendedKey).toBe(BIP49_UPUB);
    const m = KEY_VERSIONS.ypub;
    const ypub = HDKey.fromMasterSeed(seed, { private: m.priv, public: m.pub }).derive("m/49'/0'/0'").publicExtendedKey;
    expect(ypub.startsWith("ypub")).toBe(true);
    expect(deriveAddress(ypub, [0], 0, "p2sh-p2wpkh", "mainnet")).toBe("37VucYSaXLCAsxYyAPfbSi9eh4iEcbShgf");
    expect(parseWatchInput(ypub).sources[0]).toMatchObject({ kind: "hd", script: "p2sh-p2wpkh" });
  });
  it("testnet keys are refused unless allowed", () => {
    expect(parseWatchInput(BIP49_UPUB).errors[0]).toMatch(/testnet/);
    expect(parseWatchInput(BIP49_UPUB, { allowTestnet: true }).sources).toHaveLength(1);
  });
});

describe("BIP86 (taproot)", () => {
  it("derives the official receive and change addresses", () => {
    expect(deriveRange(BIP86_XPUB, [0], 0, 2, "p2tr", "mainnet")).toEqual([
      "bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr",
      "bc1p4qhjn9zdvkux4e44uhx8tc55attvtyu358kutcqkudyccelu0was9fqzwh",
    ]);
    expect(deriveAddress(BIP86_XPUB, [1], 0, "p2tr", "mainnet")).toBe("bc1p3qkhfews2uk44qtvauqyr2ttdsw7svhkl9nkm9s9c3x4ax5h60wqwruhk7");
  });
  it("tr(xpub/<0;1>/*) descriptor derives the same addresses", () => {
    const r = parseWatchInput(`tr([73c5da0a/86h/0h/0h]${BIP86_XPUB}/<0;1>/*)`);
    expect(r.errors).toEqual([]);
    expect(r.sources[0]).toMatchObject({ kind: "hd", script: "p2tr", branches: [[0], [1]], origin: "73c5da0a/86h/0h/0h" });
  });
});

describe("BIP44 (legacy)", () => {
  it("account xpub from the test mnemonic and its first address", () => {
    const root = HDKey.fromMasterSeed(mnemonicToSeedSync(MNEMONIC));
    expect(root.derive("m/44'/0'/0'").publicExtendedKey).toBe(BIP44_XPUB);
    expect(deriveAddress(BIP44_XPUB, [0], 0, "p2pkh", "mainnet")).toBe("1LqBGSKuX5yYUonjxT5qGfpUsXKYYWeabA");
  });
  it("a plain xpub has no implied script type (auto-detected by the scan)", () => {
    expect(parseWatchInput(BIP44_XPUB).sources[0]).toMatchObject({ kind: "hd", script: "auto" });
  });
});

describe("addresses", () => {
  it("accepts every mainnet type, normalizes bech32 case, drops duplicates", () => {
    const r = parseWatchInput(
      "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa\n37VucYSaXLCAsxYyAPfbSi9eh4iEcbShgf, BC1QCR8TE4KR609GCAWUTMRZA0J4XV80JY8Z306FYU\nbc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr 1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa",
    );
    expect(r.errors).toEqual([]);
    expect(r.sources.map((s) => (s.kind === "address" ? [s.address, s.script] : null))).toEqual([
      ["1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa", "p2pkh"],
      ["37VucYSaXLCAsxYyAPfbSi9eh4iEcbShgf", "p2sh-p2wpkh"],
      ["bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu", "p2wpkh"],
      ["bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr", "p2tr"],
    ]);
  });
  it("rejects typos and testnet addresses", () => {
    expect(addressType("1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNb")).toBeNull(); // bad checksum
    expect(parseWatchInput("tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx").errors[0]).toMatch(/testnet/);
    expect(parseWatchInput("hello").errors[0]).toMatch(/not a valid/);
  });
});

describe("descriptors", () => {
  it("checksum matches the BIP380 vector", () => {
    expect(descriptorChecksum("raw(deadbeef)")).toBe("89f8spxm");
  });
  it("validates checksums when present", () => {
    const body = `wpkh(${BIP84_ZPUB.replace(/^zpub/, "zpub")}/0/*)`;
    // zpub inside a descriptor is unusual but accepted (its prefix fixes the network)
    const good = `${body}#${descriptorChecksum(body)}`;
    expect(parseDescriptor(good)).toMatchObject({ kind: "key", script: "p2wpkh" });
    expect(parseDescriptor(`${body}#aaaaaaaa`)).toMatchObject({ error: expect.stringMatching(/checksum/) });
    expect(parseDescriptor("raw(deedbeef)#89f8spxm")).toMatchObject({ error: expect.stringMatching(/checksum/) });
  });
  it("receive and change descriptors of one key merge into one source", () => {
    const r = parseWatchInput(`wpkh([73c5da0a/84h/0h/0h]${BIP84_ZPUB}/0/*)\nwpkh([73c5da0a/84h/0h/0h]${BIP84_ZPUB}/1/*)`);
    expect(r.sources).toHaveLength(1);
    expect(r.sources[0]).toMatchObject({ branches: [[0], [1]] });
  });
  it("sh(wpkh(pubkey)) and addr() give single addresses", () => {
    const r = parseWatchInput("sh(wpkh(03a1af804ac108a8a51782198c2d034b28bf90c8803f5a53f76276fa69a4eae77f))\naddr(1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa)", { allowTestnet: true });
    expect(r.errors).toEqual([]);
    // BIP49's first receive public key, here encoded for mainnet
    expect(r.sources[0]).toMatchObject({ kind: "address", script: "p2sh-p2wpkh" });
    expect(r.sources[1]).toMatchObject({ kind: "address", address: "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa" });
  });
  it("refuses hardened steps after an xpub, multisig and script trees", () => {
    expect(parseWatchInput(`wpkh(${BIP84_ZPUB}/0h/*)`).errors[0]).toMatch(/Hardened/);
    expect(parseWatchInput(`wsh(sortedmulti(2,${BIP86_XPUB}/0/*,${BIP44_XPUB}/0/*))`).errors[0]).toMatch(/Multisig/);
    expect(parseWatchInput(`tr(${BIP86_XPUB}/0/*,pk(${BIP44_XPUB}/0/*))`).errors[0]).toMatch(/script trees/);
  });
});

describe("secrets are refused", () => {
  it("extended private keys (alone or inside descriptors)", () => {
    const xprv = "xprv9xgqHN7yz9MwCkxsBPN5qetuNdQSUttZNKw1dcYTV4mkaAFiBVGQziHs3NRSWMkCzvgjEe3n9xV8oYywvM8at9yRqyaZVz6TYYhX98VjsUk";
    expect(detectSecret(xprv)).toBe("extended-private-key");
    expect(detectSecret(`tr([73c5da0a/86h/0h/0h]${xprv}/0/*)`)).toBe("extended-private-key");
    expect(detectSecret("zprvAdG4iTXWBoARxkkzNpNh8r6Qag3irQB8PzEMkAFeTRXxHpbF9z4QgEvBRmfvqWvGp42t42nvgGpNgYSJA9iefm1yYNZKEm7z6qUWCroSQnE")).toBe("extended-private-key");
    const r = parseWatchInput(`${BIP84_ZPUB}\n${xprv}`);
    expect(r.secret).toBe("extended-private-key");
    expect(r.sources).toEqual([]); // nothing at all is kept
  });
  it("WIF private keys (BIP84 vector keys, compressed and uncompressed)", () => {
    expect(detectSecret("KyZpNDKnfs94vbrwhJneDi77V6jF64PWPF8x5cdJb8ifgg2DUc9d")).toBe("wif");
    expect(detectSecret("5KYZdUEo39z3FPrtuX2QbbwGnNP5zTd7yyr2SC1j299sBCnWjss")).toBe("wif");
    expect(detectSecret("wpkh(L4rK1yDtCWekvXuE6oXD9jCYfFNV2cWRpVuPLBcCU2z8TrisoyY1)")).toBe("wif");
    expect(detectSecret("cULrpoZGXiuC19Uhvykx7NugygA3k86b3hmdCeyvHYQZSxojGyXJ")).toBe("wif");
  });
  it("seed phrases", () => {
    expect(detectSecret(MNEMONIC)).toBe("seed-phrase");
    expect(detectSecret(MNEMONIC.split(" ").join("\n"))).toBe("seed-phrase");
    expect(parseWatchInput(MNEMONIC).errors[0]).toMatch(/seed phrase/);
  });
  it("raw hex keys, but not taproot x-only public keys", () => {
    expect(detectSecret("c9bdb49cfbaedca21c4b1f3a7803c34636b1d7dc55a717132443fc3f4c5867e8")).toBe("hex-private-key");
    expect(detectSecret("tr(cc8a4bc64d897bddc5fbc2f670f7a8ba0b386779106cf1223c6fc5d7cd6fc115)")).toBeNull();
  });
  it("leaves addresses, xpubs and descriptors alone", () => {
    for (const s of [
      "1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa",
      "bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr",
      BIP84_ZPUB,
      BIP86_XPUB,
      `tr([73c5da0a/86h/0h/0h]${BIP86_XPUB}/<0;1>/*)#abcdefgh`,
      "sh(wpkh(03a1af804ac108a8a51782198c2d034b28bf90c8803f5a53f76276fa69a4eae77f))",
    ]) {
      expect(detectSecret(s)).toBeNull();
    }
  });
  it("taproot x-only key in tr() derives the BIP86 output", () => {
    const r = parseWatchInput("tr(cc8a4bc64d897bddc5fbc2f670f7a8ba0b386779106cf1223c6fc5d7cd6fc115)");
    expect(r.sources[0]).toMatchObject({ kind: "address", address: "bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr" });
  });
});
