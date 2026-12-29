import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { BASE_CSP, SECURITY_HEADERS } from "./securityHeaders";

describe("security headers", () => {
  const get = (k: string) => SECURITY_HEADERS.find((h) => h.key === k)?.value;

  it("sets the baseline set", () => {
    expect(get("X-Content-Type-Options")).toBe("nosniff");
    expect(get("X-Frame-Options")).toBe("DENY");
    expect(get("Referrer-Policy")).toBeTruthy();
    expect(get("Permissions-Policy")).toContain("camera=()");
    expect(get("Content-Security-Policy")).toBe(BASE_CSP);
    expect(BASE_CSP).toContain("frame-ancestors 'none'");
  });

  it("is wired into next.config.ts and the Caddyfile", () => {
    const next = readFileSync(resolve(__dirname, "../../next.config.ts"), "utf8");
    expect(next).toContain("SECURITY_HEADERS");
    const caddy = readFileSync(resolve(__dirname, "../../../Caddyfile"), "utf8");
    for (const h of ["Strict-Transport-Security", "X-Content-Type-Options", "X-Frame-Options", "Referrer-Policy", "Permissions-Policy", "Content-Security-Policy", "request_body"]) {
      expect(caddy).toContain(h);
    }
    // The Caddy CSP stays in step with this file.
    expect(caddy).toContain(BASE_CSP);
  });
});
