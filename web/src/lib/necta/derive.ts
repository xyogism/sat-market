/**
 * Watch-only wallet inputs -> addresses, in the browser.
 *
 * A wallet is one text box: any mix of addresses, extended public keys
 * (xpub / ypub / zpub, and patch 54 Ypub / Zpub) and output descriptors, one per line. parseWatchInput
 * turns it into sources; deriveAddress produces the addresses of an HD
 * source (receive branch 0, change branch 1, ...). The xpub itself never
 * leaves the browser: only the derived addresses are looked up.
 *
 * Libraries: @scure/bip32 (BIP32 public derivation) and @scure/btc-signer
 * (address encoding: P2PKH, P2SH-P2WPKH, P2WPKH, P2TR with the BIP86 tweak).
 * Both audited, pure JavaScript, no WebAssembly.
 */
import { HDKey, type Versions } from "@scure/bip32";
import { hex } from "@scure/base";
import * as btc from "@scure/btc-signer";
import { type DescriptorScript, looksLikeDescriptor, parseDescriptor } from "./descriptor";
import { detectSecret, SECRET_MESSAGES, type SecretKind } from "./secrets";

export type ScriptType = DescriptorScript;
export type Network = "mainnet" | "testnet";

export const SCRIPT_LABELS: Record<ScriptType, string> = {
  p2pkh: "Legacy (P2PKH, 1...)",
  "p2sh-p2wpkh": "Nested SegWit (P2SH-P2WPKH, 3...)",
  p2wpkh: "Native SegWit (P2WPKH, bc1q...)",
  p2tr: "Taproot (P2TR, bc1p...)",
};

interface KeyVersion {
  pub: number;
  priv: number;
  network: Network;
  /** The script type the prefix implies (xpub/tpub: none, the user or auto-detection picks). */
  script: ScriptType | null;
}

/** SLIP-132 version bytes for single-sig extended public keys. */
export const KEY_VERSIONS: Record<string, KeyVersion> = {
  xpub: { pub: 0x0488b21e, priv: 0x0488ade4, network: "mainnet", script: null },
  ypub: { pub: 0x049d7cb2, priv: 0x049d7878, network: "mainnet", script: "p2sh-p2wpkh" },
  zpub: { pub: 0x04b24746, priv: 0x04b2430c, network: "mainnet", script: "p2wpkh" },
  tpub: { pub: 0x043587cf, priv: 0x04358394, network: "testnet", script: null },
  upub: { pub: 0x044a5262, priv: 0x044a4e28, network: "testnet", script: "p2sh-p2wpkh" },
  vpub: { pub: 0x045f1cf6, priv: 0x045f18bc, network: "testnet", script: "p2wpkh" },
  // Patch 54: SLIP-132 multisig prefixes (Electrum / Sparrow cosigner keys). A lone Ypub / Zpub is read as one key of
  // its script type (nested / native SegWit); a real multisig needs every cosigner (add its addresses, or each key).
  Ypub: { pub: 0x0295b43f, priv: 0x0295b005, network: "mainnet", script: "p2sh-p2wpkh" },
  Zpub: { pub: 0x02aa7ed3, priv: 0x02aa7a99, network: "mainnet", script: "p2wpkh" },
  Upub: { pub: 0x024289ef, priv: 0x024285b5, network: "testnet", script: "p2sh-p2wpkh" },
  Vpub: { pub: 0x02575483, priv: 0x02575048, network: "testnet", script: "p2wpkh" },
};

/** Patch 54: a Ypub / Zpub (multisig-style prefix): its addresses are derived as a single key; say so once. */
export const isMultisigPrefix = (key: string) => /^[YZUV]pub/.test(key);
export const MULTISIG_NOTE = "Ypub/Zpub read as a single key (its own nested / native SegWit addresses). For a multisig wallet, also add the wallet's addresses.";

/** One thing to watch, parsed from a line of the wallet's text. */
export type WatchSource =
  | { kind: "address"; address: string; script: ScriptType | "other" }
  | {
      kind: "hd";
      /** The extended public key as typed (xpub/ypub/zpub/tpub...). */
      key: string;
      /** "auto" = a plain xpub/tpub: the scan tries each script type and keeps the used one. */
      script: ScriptType | "auto";
      network: Network;
      /** Unhardened steps before the index, per branch: [[0],[1]] = receive + change. */
      branches: number[][];
      origin: string | null;
      /** Where it came from: "xpub" (plain key) or "descriptor". */
      from: "xpub" | "descriptor";
    };

export interface ParseResult {
  sources: WatchSource[];
  errors: string[];
  /** Set when the text contains a private key or seed: nothing else is returned. */
  secret: SecretKind | null;
}

const btcNet = (n: Network) => (n === "mainnet" ? btc.NETWORK : btc.TEST_NETWORK);

/** The script type of an address, or null if it isn't a valid address on `network`. */
export function addressType(address: string, network: Network = "mainnet"): ScriptType | "other" | null {
  try {
    const d = btc.Address(btcNet(network)).decode(address);
    if (d.type === "pkh") return "p2pkh";
    if (d.type === "sh") return "p2sh-p2wpkh"; // could be any P2SH; close enough for labels
    if (d.type === "wpkh") return "p2wpkh";
    if (d.type === "tr") return "p2tr";
    return "other"; // P2WSH, future witness versions
  } catch {
    return null;
  }
}

export const isMainnetAddress = (a: string) => addressType(a, "mainnet") !== null;

/** Normalize: bech32 addresses are case-insensitive, Esplora wants lowercase. */
export function normalizeAddress(a: string): string {
  const s = a.trim();
  return /^(bc1|tb1|BC1|TB1)/.test(s) ? s.toLowerCase() : s;
}

function versionOf(key: string): KeyVersion | null {
  return KEY_VERSIONS[key.slice(0, 4)] ?? null;
}

function hdKeyFor(key: string): HDKey {
  const v = versionOf(key);
  if (!v) throw new Error("Unknown extended key prefix");
  const versions: Versions = { private: v.priv, public: v.pub };
  return HDKey.fromExtendedKey(key, versions);
}

/** Validate an extended public key; returns an error message or null. */
export function checkExtendedKey(key: string): string | null {
  const prefix = key.slice(0, 4);
  if (!versionOf(key)) return `"${prefix}..." isn't a supported extended public key. Use an xpub, ypub or zpub.`;
  try {
    const k = hdKeyFor(key);
    if (k.privateKey) return "This is a private key.";
    return null;
  } catch {
    return "This extended public key is invalid (typo, or cut off?).";
  }
}

/**
 * Parse a wallet's text. Refuses everything if any line holds a secret.
 * `allowTestnet` is for tests (the app is mainnet only).
 */
export function parseWatchInput(text: string, opts: { allowTestnet?: boolean } = {}): ParseResult {
  const secret = detectSecret(text);
  if (secret) return { sources: [], errors: [SECRET_MESSAGES[secret]], secret };
  const sources: WatchSource[] = [];
  const errors: string[] = [];
  const lines = text
    .split(/[\r\n]+/)
    .flatMap((l) => (looksLikeDescriptor(l) ? [l] : l.split(/[\s,;]+/)))
    .map((l) => l.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const short = (s: string) => (s.length > 18 ? `${s.slice(0, 10)}…${s.slice(-6)}` : s);
  for (const line of lines) {
    if (looksLikeDescriptor(line)) {
      const d = parseDescriptor(line);
      if ("error" in d) {
        errors.push(`${short(line)}: ${d.error}`);
        continue;
      }
      if (d.kind === "addr") {
        addAddress(d.address, line);
        continue;
      }
      if (d.key.type === "pubkey") {
        try {
          addAddress(addressFromPubkey(hex.decode(d.key.hex), d.script, "mainnet"), line);
        } catch {
          errors.push(`${short(line)}: invalid public key.`);
        }
        continue;
      }
      const err = checkExtendedKey(d.key.key);
      if (err) {
        errors.push(`${short(line)}: ${err}`);
        continue;
      }
      const v = versionOf(d.key.key)!;
      if (v.network === "testnet" && !opts.allowTestnet) {
        errors.push(`${short(line)}: testnet keys aren't supported (mainnet only).`);
        continue;
      }
      if (!d.key.wildcard) {
        // A single derived key, e.g. wpkh(xpub/0/5): one address.
        try {
          const node = d.key.branches[0].reduce((k, i) => k.deriveChild(i), hdKeyFor(d.key.key));
          addAddress(addressFromPubkey(node.publicKey!, d.script, v.network), line);
        } catch {
          errors.push(`${short(line)}: couldn't derive this key.`);
        }
        continue;
      }
      pushHd({ kind: "hd", key: d.key.key, script: d.script, network: v.network, branches: d.key.branches, origin: d.key.origin, from: "descriptor" });
      continue;
    }
    if (/^[xyztuvYZUV]pub/.test(line) && line.length > 100) {
      const err = checkExtendedKey(line);
      if (err) {
        errors.push(`${short(line)}: ${err}`);
        continue;
      }
      const v = versionOf(line)!;
      if (v.network === "testnet" && !opts.allowTestnet) {
        errors.push(`${short(line)}: testnet keys aren't supported (mainnet only).`);
        continue;
      }
      pushHd({ kind: "hd", key: line, script: v.script ?? "auto", network: v.network, branches: [[0], [1]], origin: null, from: "xpub" });
      if (isMultisigPrefix(line) && !errors.includes(MULTISIG_NOTE)) errors.push(MULTISIG_NOTE);
      continue;
    }
    addAddress(line, line);
  }
  return { sources, errors, secret: null };

  function addAddress(raw: string, line: string) {
    const a = normalizeAddress(raw);
    let t = addressType(a, "mainnet");
    if (t === null && opts.allowTestnet) t = addressType(a, "testnet");
    if (t === null) {
      const testnet = addressType(a, "testnet") !== null;
      errors.push(`${short(line)}: ${testnet ? "testnet addresses aren't supported (mainnet only)." : "not a valid bitcoin address, xpub or descriptor."}`);
      return;
    }
    if (seen.has(a)) return;
    seen.add(a);
    sources.push({ kind: "address", address: a, script: t });
  }

  function pushHd(src: Extract<WatchSource, { kind: "hd" }>) {
    // Merge receive/change descriptors of the same key and script (Bitcoin Core lists them separately).
    const same = sources.find((s): s is Extract<WatchSource, { kind: "hd" }> => s.kind === "hd" && s.key === src.key && s.script === src.script);
    if (same) {
      for (const b of src.branches) if (!same.branches.some((x) => x.join("/") === b.join("/"))) same.branches.push(b);
      return;
    }
    sources.push(src);
  }
}

/** The address paying to `pubkey` (33-byte compressed, or 32-byte x-only for taproot). */
export function addressFromPubkey(pubkey: Uint8Array, script: ScriptType, network: Network = "mainnet"): string {
  const net = btcNet(network);
  switch (script) {
    case "p2pkh":
      return btc.p2pkh(pubkey, net).address!;
    case "p2wpkh":
      return btc.p2wpkh(pubkey, net).address!;
    case "p2sh-p2wpkh":
      return btc.p2sh(btc.p2wpkh(pubkey, net), net).address!;
    case "p2tr":
      // Key path only, BIP86: the internal key is tweaked with an empty script tree.
      return btc.p2tr(pubkey.length === 33 ? pubkey.slice(1) : pubkey, undefined, net).address!;
  }
}

/** Branch nodes are cached: deriving 0..N on one branch costs one child derivation each. */
const branchCache = new Map<string, HDKey>();

/** Address `index` on `branch` of an HD source, for a concrete script type. */
export function deriveAddress(key: string, branch: number[], index: number, script: ScriptType, network: Network): string {
  const id = `${key}/${branch.join("/")}`;
  let node = branchCache.get(id);
  if (!node) {
    node = branch.reduce((k, i) => k.deriveChild(i), hdKeyFor(key));
    if (branchCache.size > 200) branchCache.clear();
    branchCache.set(id, node);
  }
  return addressFromPubkey(node.deriveChild(index).publicKey!, script, network);
}

/** Addresses [from, from + count) on a branch. */
export function deriveRange(key: string, branch: number[], from: number, count: number, script: ScriptType, network: Network): string[] {
  const out: string[] = [];
  for (let i = from; i < from + count; i++) out.push(deriveAddress(key, branch, i, script, network));
  return out;
}

/** "m/84'/0'/0'" style label for a branch: ".../0/*" (receive), ".../1/*" (change). */
export function branchLabel(branch: number[]): string {
  if (branch.length === 1 && branch[0] === 0) return "receive";
  if (branch.length === 1 && branch[0] === 1) return "change";
  return branch.length ? `/${branch.join("/")}/*` : "/*";
}
