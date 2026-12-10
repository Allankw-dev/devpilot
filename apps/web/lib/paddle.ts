// Loads Paddle.js, Paddle's own checkout script, from Paddle's CDN (Paddle requires it to be
// loaded from there) only when someone starts a checkout. The checkout runs in Paddle's frame:
// card details never touch DevPilot. The CSP allows Paddle's origins only when the web app is
// built with NEXT_PUBLIC_BILLING_PROVIDER=paddle (lib/security-headers.mjs).

export const PADDLE_SCRIPT = "https://cdn.paddle.com/paddle/v2/paddle.js";

export interface PaddleEvent {
  name?: string;
}

interface PaddleGlobal {
  Environment: { set(environment: string): void };
  Initialize(options: { token: string; eventCallback?: (event: PaddleEvent) => void }): void;
  Checkout: { open(options: { transactionId: string }): void };
}

declare global {
  interface Window {
    Paddle?: PaddleGlobal;
  }
}

let ready: Promise<PaddleGlobal> | null = null;
let listener: ((event: PaddleEvent) => void) | null = null;

function inject(): Promise<PaddleGlobal> {
  return new Promise((resolve, reject) => {
    if (window.Paddle) return resolve(window.Paddle);
    const script = document.createElement("script");
    script.src = PADDLE_SCRIPT;
    script.async = true;
    script.onload = () => (window.Paddle ? resolve(window.Paddle) : reject(new Error("Paddle.js did not load")));
    script.onerror = () => reject(new Error("Paddle.js could not be loaded"));
    document.head.appendChild(script);
  });
}

/** Load and initialize Paddle.js once per page. Later calls reuse it; `onEvent` is replaced so
 * the card that opened the latest checkout hears its events. */
export async function loadPaddle(
  environment: "sandbox" | "production",
  token: string,
  onEvent: (event: PaddleEvent) => void,
): Promise<PaddleGlobal> {
  listener = onEvent;
  if (!ready) {
    ready = inject()
      .then((paddle) => {
        if (environment === "sandbox") paddle.Environment.set("sandbox");
        paddle.Initialize({ token, eventCallback: (event) => listener?.(event) });
        return paddle;
      })
      .catch((err: unknown) => {
        ready = null; // let a later click try again
        throw err;
      });
  }
  return ready;
}

/** For tests: forget the loaded instance. */
export function resetPaddleForTests() {
  ready = null;
  listener = null;
}
