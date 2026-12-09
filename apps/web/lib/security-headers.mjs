// Security headers for the web app. Plain .mjs because next.config.mjs can't import TypeScript.
//
// The Content-Security-Policy is ENFORCED in production: it was checked page by page in a browser
// against a production build (docs/SECURITY.md) and blocked nothing the app needs. In development
// it stays report-only, because dev tooling (hot reload, overlays) changes often and a blocked
// script would blank the page. It still allows inline scripts (Next.js needs them without a
// per-request nonce), so it limits where data can go more than it stops injected scripts.

/** @param {string | undefined} url */
function originOf(url) {
  if (!url) return undefined;
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
}

/**
 * @param {{ isProd: boolean, apiUrl?: string, supabaseUrl?: string }} options
 * @returns {string}
 */
export function contentSecurityPolicy({ isProd, apiUrl, supabaseUrl }) {
  const connect = ["'self'", originOf(apiUrl), originOf(supabaseUrl)].filter(Boolean);
  // `next dev` needs eval for hot reload and a websocket back to the dev server.
  if (!isProd) connect.push("ws://localhost:*", "ws://127.0.0.1:*");
  const scripts = isProd ? "'self' 'unsafe-inline'" : "'self' 'unsafe-inline' 'unsafe-eval'";

  const directives = [
    "default-src 'self'",
    `script-src ${scripts}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src ${connect.join(" ")}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ];
  // Not in development: VS Code's built-in browser shows pages inside a frame.
  if (isProd) directives.push("frame-ancestors 'none'");
  return directives.join("; ");
}

/**
 * @param {{ isProd: boolean, apiUrl?: string, supabaseUrl?: string }} options
 * @returns {{ key: string, value: string }[]}
 */
export function securityHeaders(options) {
  const headers = [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
    // Another site that opens DevPilot in a window (or that DevPilot opens) gets no handle on it.
    // Sign-in redirects rather than using a popup, so this doesn't get in its way.
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    {
      key: options.isProd ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only",
      value: contentSecurityPolicy(options),
    },
  ];
  if (options.isProd) {
    // Production only: HTTPS is not available on localhost, and the dev server is shown in a frame.
    headers.push({ key: "X-Frame-Options", value: "DENY" });
    headers.push({ key: "Strict-Transport-Security", value: "max-age=31536000" });
  }
  return headers;
}
