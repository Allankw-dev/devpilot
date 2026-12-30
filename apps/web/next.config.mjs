import { securityHeaders } from "./lib/security-headers.mjs";

const isProd = process.env.NODE_ENV === "production";
const sentryDsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Don't announce the framework and version to every visitor (X-Powered-By: Next.js).
  poweredByHeader: false,
  // Crash reports name lines of minified code; Sentry fetches these maps to show the real ones. They
  // let anyone read the web app's source, which is public anyway (docs/ERROR_TRACKING.md).
  productionBrowserSourceMaps: Boolean(sentryDsn),
  // The Docker image sets NEXT_OUTPUT=standalone: a self-contained server with only the files it
  // needs. Local `npm run build` / `npm start` are unchanged.
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders({
          isProd,
          apiUrl: process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8001",
          supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
          paddle: process.env.NEXT_PUBLIC_BILLING_PROVIDER === "paddle",
          sentryDsn,
        }),
      },
    ];
  },
};

export default nextConfig;
