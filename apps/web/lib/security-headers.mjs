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

// Paddle's checkout (docs/BILLING.md), allowed only when the app is built with
// NEXT_PUBLIC_BILLING_PROVIDER=paddle. Paddle.js must come from its CDN; the checkout itself runs in
// Paddle's frame. Checked in a browser? See docs/BILLING.md before relying on this list.
export const PADDLE_SCRIPT_ORIGIN = "https://cdn.paddle.com";
export const PADDLE_FRAME_ORIGINS = ["https://buy.paddle.com", "https://sandbox-buy.paddle.com"];
export const PADDLE_CONNECT_ORIGIN = "https://*.paddle.com";

/**
 * @param {{ isProd: boolean, apiUrl?: string, supabaseUrl?: string, paddle?: boolean, sentryDsn?: string }} options
 * @returns {string}
 */
export function contentSecurityPolicy({ isProd, apiUrl, supabaseUrl, paddle = false, sentryDsn }) {
  // Crash reports (docs/ERROR_TRACKING.md): the DSN's origin, only when the app is built with one.
  const connect = ["'self'", originOf(apiUrl), originOf(supabaseUrl), originOf(sentryDsn)].filter(Boolean);
  if (paddle) connect.push(PADDLE_CONNECT_ORIGIN);
  // `next dev` needs eval for hot reload and a websocket back to the dev server.
  if (!isProd) connect.push("ws://localhost:*", "ws://127.0.0.1:*");
  let scripts = isProd ? "'self' 'unsafe-inline'" : "'self' 'unsafe-inline' 'unsafe-eval'";
  if (paddle) scripts += ` ${PADDLE_SCRIPT_ORIGIN}`;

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
  if (paddle) directives.push(`frame-src ${PADDLE_FRAME_ORIGINS.join(" ")}`);
  // Not in development: VS Code's built-in browser shows pages inside a frame.
  if (isProd) directives.push("frame-ancestors 'none'");
  return directives.join("; ");
}

/**
 * @param {{ isProd: boolean, apiUrl?: string, supabaseUrl?: string, paddle?: boolean, sentryDsn?: string }} options
 * @returns {{ key: string, value: string }[]}
 */
export function securityHeaders(options) {
  // Paddle's checkout frame may offer Apple Pay and Google Pay, which need the Payment Request API.
  const payment = options.paddle
    ? `payment=(${PADDLE_FRAME_ORIGINS.map((o) => `"${o}"`).join(" ")})`
    : "payment=()";
  const headers = [
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: `camera=(), microphone=(), geolocation=(), ${payment}` },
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
