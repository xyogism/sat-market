/**
 * The NECTA Map is watch-only: it takes addresses, extended PUBLIC keys and
 * output descriptors, never anything that can spend. This module spots the
 * things people paste by mistake (an xprv, a WIF private key, a seed phrase)
 * so the form can refuse them before anything is stored or sent anywhere.
 *
 * Pure and conservative: it would rather refuse a harmless-looking string
 * (a 64-character hex txid) than accept a real key. Runs in the browser.
 */

export type SecretKind = "extended-private-key" | "wif" | "seed-phrase" | "hex-private-key" | "minikey";

export const SECRET_MESSAGES: Record<SecretKind, string> = {
  "extended-private-key":
    "This is an extended PRIVATE key (xprv/yprv/zprv/tprv). It can spend your bitcoin. Never paste it into any website. Use the matching xpub/ypub/zpub instead.",
  wif: "This looks like a private key (WIF). It can spend your bitcoin. Never paste it into any website. Add the address instead.",
  "seed-phrase":
    "This looks like a seed phrase (recovery words). Anyone with these words can take your bitcoin. Never type them into any website. Add your wallet's xpub/zpub or its addresses instead.",
  "hex-private-key":
    "A 64-character hex string can be a raw private key, so it is not accepted. The NECTA Map only takes addresses, xpubs (ypub/zpub) and output descriptors.",
  minikey: "This looks like a mini private key. It can spend bitcoin. Never paste it into any website.",
};

const B58 = "[1-9A-HJ-NP-Za-km-z]";
// xprv, yprv, zprv, Yprv, Zprv (multisig), tprv, uprv, vprv, Uprv, Vprv: 111 base58 characters.
const EXT_PRIV = new RegExp(`^[xyzYZtuvUV]prv${B58}{100,112}$`);
// WIF: 5H/5J/5K... (51 chars, uncompressed mainnet), K/L... (52, compressed mainnet), 9.../c... testnet.
const WIF = new RegExp(`^(5[HJK]${B58}{49}|[KL]${B58}{51}|9${B58}{50}|c${B58}{51})$`);
const MINIKEY = new RegExp(`^S(${B58}{21}|${B58}{29})$`);

/**
 * What kind of secret `text` contains, or null when it looks safe. Checks
 * every token of the text (several lines, descriptors, JSON all work):
 * tokens are split at spaces, brackets, commas, quotes, slashes and "#".
 */
export function detectSecret(text: string): SecretKind | null {
  const s = text.trim();
  if (s === "") return null;
  // Seed phrases: 12+ words of lowercase letters (BIP39 words are 3-8 letters; Electrum seeds too).
  for (const chunk of [s, ...s.split(/[\r\n]+/)]) {
    const words = chunk.trim().toLowerCase().split(/[\s,]+/).filter(Boolean);
    if (words.length >= 12 && words.length <= 25 && words.filter((w) => /^[a-z]{3,8}$/.test(w)).length >= words.length - 1) {
      return "seed-phrase";
    }
  }
  const tokens = s.split(/[\s()[\],#"'/{}:;<>=]+/).filter(Boolean);
  for (const t of tokens) {
    if (EXT_PRIV.test(t)) return "extended-private-key";
    if (/^(bc1|tb1|bcrt1)/i.test(t)) continue; // bech32 addresses
    if (WIF.test(t)) return "wif";
    if (MINIKEY.test(t)) return "minikey";
    if (/^[0-9a-fA-F]{64}$/.test(t)) {
      // tr(<x-only public key>) legitimately has 64 hex characters.
      const inTr = new RegExp(`tr\\(\\s*(\\[[^\\]]*\\])?${t}\\s*\\)`).test(s);
      if (!inTr) return "hex-private-key";
    }
  }
  return null;
}
