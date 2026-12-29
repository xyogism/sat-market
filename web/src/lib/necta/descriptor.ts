/**
 * Output descriptors (BIP 380-386), the watch-only subset the NECTA Map
 * needs: pkh(), wpkh(), sh(wpkh()), tr() with a key path only, and addr().
 * Keys: an extended public key with an optional origin and an unhardened
 * path ending in /* or /<0;1>/* (receive and change in one), or one plain
 * public key (hex). The #checksum is optional; when present it must match.
 *
 *   wpkh([d34db33f/84h/0h/0h]xpub6.../<0;1>/*)#abcdefgh
 *   tr(xpub6.../0/*)
 *   sh(wpkh(03a1af80...))
 *
 * Multisig (multi, sortedmulti, wsh) and taproot script trees are refused
 * with a clear message (not supported yet).
 */

export const INPUT_CHARSET = "0123456789()[],'/*abcdefgh@:$%{}IJKLMNOPQRSTUVWXYZ&+-.;<=>?!^_|~ijklmnopqrstuvwxyzABCDEFGH`#\"\\ ";
const CHECKSUM_CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const GENERATOR = ["0xf5dee51989", "0xa9fdca3312", "0x1bab10e32d", "0x3706b1677a", "0x644d626ffd"].map((h) => BigInt(h));

function polymod(symbols: number[]): bigint {
  let chk = BigInt(1);
  const mask = BigInt("0x7ffffffff");
  for (const value of symbols) {
    const top = chk >> BigInt(35);
    chk = ((chk & mask) << BigInt(5)) ^ BigInt(value);
    for (let i = 0; i < 5; i++) if ((top >> BigInt(i)) & BigInt(1)) chk ^= GENERATOR[i];
  }
  return chk;
}

function expand(s: string): number[] | null {
  const groups: number[] = [];
  const symbols: number[] = [];
  for (const c of s) {
    const v = INPUT_CHARSET.indexOf(c);
    if (v < 0) return null;
    symbols.push(v & 31);
    groups.push(v >> 5);
    if (groups.length === 3) {
      symbols.push(groups[0] * 9 + groups[1] * 3 + groups[2]);
      groups.length = 0;
    }
  }
  if (groups.length === 1) symbols.push(groups[0]);
  else if (groups.length === 2) symbols.push(groups[0] * 3 + groups[1]);
  return symbols;
}

/** The 8-character checksum of a descriptor (without "#..."), or null for invalid characters. */
export function descriptorChecksum(desc: string): string | null {
  const symbols = expand(desc);
  if (!symbols) return null;
  const chk = polymod([...symbols, 0, 0, 0, 0, 0, 0, 0, 0]) ^ BigInt(1);
  let out = "";
  for (let i = 0; i < 8; i++) out += CHECKSUM_CHARSET[Number((chk >> BigInt(5 * (7 - i))) & BigInt(31))];
  return out;
}

/** Split "desc#checksum"; error when the checksum is malformed or wrong. */
export function checkDescriptor(text: string): { body: string; error?: string } {
  const s = text.trim();
  const hash = s.lastIndexOf("#");
  if (hash < 0) return expand(s) ? { body: s } : { body: s, error: "The descriptor has characters descriptors can't contain." };
  const body = s.slice(0, hash);
  const given = s.slice(hash + 1);
  if (!/^[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{8}$/.test(given)) return { body, error: "The descriptor's checksum (after #) should be 8 characters." };
  const want = descriptorChecksum(body);
  if (want === null) return { body, error: "The descriptor has characters descriptors can't contain." };
  if (want !== given) return { body, error: "The descriptor's checksum doesn't match: it was probably mistyped or cut off." };
  return { body };
}

export type DescriptorScript = "p2pkh" | "p2sh-p2wpkh" | "p2wpkh" | "p2tr";

export type DescriptorKey =
  | { type: "extended"; key: string; origin: string | null; /** Fixed unhardened steps per branch before the wildcard, e.g. [[0],[1]] for /<0;1>/*. */ branches: number[][]; wildcard: boolean }
  | { type: "pubkey"; hex: string; origin: string | null };

export type ParsedDescriptor =
  | { kind: "key"; script: DescriptorScript; key: DescriptorKey }
  | { kind: "addr"; address: string };

const WRAPPERS: { re: RegExp; script: DescriptorScript }[] = [
  { re: /^sh\(wpkh\((.*)\)\)$/, script: "p2sh-p2wpkh" },
  { re: /^wpkh\((.*)\)$/, script: "p2wpkh" },
  { re: /^pkh\((.*)\)$/, script: "p2pkh" },
  { re: /^tr\((.*)\)$/, script: "p2tr" },
];

/** Parse one KEY expression (origin, key, path). */
export function parseKeyExpression(text: string, script: DescriptorScript): DescriptorKey | { error: string } {
  let s = text.trim();
  let origin: string | null = null;
  const o = /^\[([0-9a-fA-F]{8}(?:\/\d+['hH]?)*)\]/.exec(s);
  if (o) {
    origin = o[1];
    s = s.slice(o[0].length);
  } else if (s.startsWith("[")) {
    return { error: "The key origin [fingerprint/path] is malformed." };
  }
  // Plain public key.
  if (/^[0-9a-fA-F]+$/.test(s)) {
    const okLen = script === "p2tr" ? s.length === 64 || s.length === 66 : s.length === 66 && /^0[23]/.test(s);
    if (!okLen) return { error: script === "p2tr" ? "tr() needs a 32-byte (64 hex) or compressed public key." : "Expected a compressed public key (66 hex characters starting with 02 or 03)." };
    return { type: "pubkey", hex: s.toLowerCase(), origin };
  }
  const m = /^([1-9A-HJ-NP-Za-km-z]{100,120})((?:\/[^/]+)*)$/.exec(s);
  if (!m) return { error: "Expected an extended public key (xpub...) or a public key." };
  const key = m[1];
  const steps = m[2].split("/").filter(Boolean);
  let wildcard = false;
  let branches: number[][] = [[]];
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (step === "*") {
      if (i !== steps.length - 1) return { error: "The wildcard /* must be the last step." };
      wildcard = true;
    } else if (/^\*['hH]$/.test(step) || /^\d+['hH]$/.test(step)) {
      return { error: "Hardened steps after an xpub can't be derived without the private key. Use the account-level xpub (with /0/* and /1/*)." };
    } else if (/^<\d+(;\d+)+>$/.test(step)) {
      const alts = step.slice(1, -1).split(";").map(Number);
      if (branches.length > 1) return { error: "Only one <a;b> multipath step is allowed." };
      branches = alts.map((a) => [...branches[0], a]);
    } else if (/^\d+$/.test(step)) {
      const n = Number(step);
      if (n >= 0x80000000) return { error: "Derivation index out of range." };
      branches = branches.map((b) => [...b, n]);
    } else {
      return { error: `"${step.slice(0, 12)}" is not a derivation step.` };
    }
  }
  return { type: "extended", key, origin, branches, wildcard };
}

/** Parse a full descriptor string. */
export function parseDescriptor(text: string): ParsedDescriptor | { error: string } {
  const { body, error } = checkDescriptor(text);
  if (error) return { error };
  const s = body.replace(/\s+/g, "");
  const addr = /^addr\(([^()]+)\)$/.exec(s);
  if (addr) return { kind: "addr", address: addr[1] };
  if (/^(sh\()?(wsh\()?(multi|sortedmulti|multi_a|sortedmulti_a)\(/.test(s) || /^wsh\(/.test(s) || /^sh\((multi|sortedmulti)/.test(s)) {
    return { error: "Multisig descriptors aren't supported yet. Add the multisig wallet's addresses instead." };
  }
  for (const w of WRAPPERS) {
    const m = w.re.exec(s);
    if (!m) continue;
    if (w.script === "p2tr" && m[1].includes(",")) return { error: "Taproot descriptors with script trees aren't supported yet (key path only: tr(KEY))." };
    const key = parseKeyExpression(m[1], w.script);
    if ("error" in key) return key;
    return { kind: "key", script: w.script, key };
  }
  return { error: "Unsupported descriptor. Supported: pkh(), wpkh(), sh(wpkh()), tr(KEY) and addr()." };
}

/** Looks like a descriptor (starts with a script function)? */
export const looksLikeDescriptor = (s: string) => /^\s*(addr|pkh|wpkh|sh|wsh|tr|multi|sortedmulti|combo|raw|pk)\(/.test(s);
