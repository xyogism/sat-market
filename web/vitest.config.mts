// Vitest settings: the "@/..." import alias (like tsconfig.json) and an empty
// stand-in for Next's "server-only" marker package, so server modules can be
// unit tested. No test needs a database.
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": fileURLToPath(new URL("./src/lib/server/server-only-stub.ts", import.meta.url)),
    },
  },
  test: {
    // A few simulation tests run the full calculator over 15 years of daily prices.
    testTimeout: 20_000,
  },
});
