import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { NextConfig } from "next";
import { SECURITY_HEADERS } from "./src/lib/securityHeaders";

// Local development: Next.js only reads .env files from /web, but this repo
// keeps ONE .env at the repo root (shared with the worker and docker compose).
// Load it here so `npm run dev` picks up DATABASE_URL. In Docker, the real
// environment variables are passed in by docker-compose.yml instead.
const rootEnv = resolve(process.cwd(), "../.env");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const nextConfig: NextConfig = {
  // Produce a self-contained server in .next/standalone (with only the
  // node_modules it really needs), which keeps the Docker image small.
  output: "standalone",

  // Next.js 16 defaults (from create-next-app): data is fetched fresh on
  // every request unless you opt into caching with "use cache". Pages that
  // read the database wrap that part in <Suspense> (see app/goods/[slug]/page.tsx).
  cacheComponents: true,
  partialPrefetching: true,

  // Baseline security headers on every response (also set by Caddy, with HSTS).
  // Don't advertise the framework version.
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },

  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
