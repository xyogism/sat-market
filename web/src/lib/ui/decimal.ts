/**
 * Patch 62: a number typed into a text field, read without fighting the typing. The field keeps the raw string
 * ("33.", ".5", "1,234.") while the user types; this reads the number it means. "" -> null (unknown); a string that
 * isn't a number yet (".", "-", "abc") -> undefined (keep the last value, keep the raw text on screen).
 */
export function parseDecimalInput(raw: string): number | null | undefined {
  const s = raw.trim().replace(/[$,%\s]/g, "");
  if (s === "") return null;
  if (!/^-?(?:\d+\.?\d*|\.\d+)$/.test(s)) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}
