/**
 * Baseline security headers for every response (next.config.ts headers()).
 * The Caddyfile sets the same set (plus HSTS) at the edge; this copy covers
 * `next dev` / direct access to the web container.
 *
 * Deliberately NOT here: a full script-src Content-Security-Policy. Next.js
 * inlines scripts, so a strict CSP needs a
 * nonce setup and a Report-Only trial first (see satmarket-security-checklist.md).
 * What is enforced is the part that can't break pages: no framing (clickjacking),
 * no <base>/<object> injection, forms only post to ourselves.
 */
export const BASE_CSP = "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'";

export const SECURITY_HEADERS: { key: string; value: string }[] = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Content-Security-Policy", value: BASE_CSP },
];
