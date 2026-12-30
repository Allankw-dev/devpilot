/**
 * Reports crashes in the browser to Sentry when the app is built with NEXT_PUBLIC_SENTRY_DSN
 * (docs/ERROR_TRACKING.md). Sentry's code is downloaded only when something has actually crashed,
 * and `sentry-client.ts` decides what is sent.
 */
import { ApiError, NoAnswerError } from "@/lib/api";

/** One broken page can fail on every render; a few reports say as much as hundreds. */
const MAX_REPORTS = 5;

let reports = 0;
const reported = new WeakSet<object>();

export function trackError(error: unknown): void {
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (!dsn || !(error instanceof Error) || reported.has(error) || reports >= MAX_REPORTS) return;
  reported.add(error);
  reports += 1;
  import("@/lib/sentry-client")
    .then(({ send }) => send(error, dsn))
    .catch(() => {
      // Offline or blocked: a report that can't be sent must never cause another error.
    });
}

/** Report what no error page catches. Returns a function that stops it. */
export function watchForCrashes(): () => void {
  const onError = (event: ErrorEvent) => {
    if (isOurCrash(event.error)) trackError(event.error);
  };
  const onRejection = (event: PromiseRejectionEvent) => {
    if (isOurCrash(event.reason)) trackError(event.reason);
  };
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
  };
}

/** Not a browser extension, a request that was cancelled or lost its connection, or an answer the API gave. */
function isOurCrash(error: unknown): boolean {
  if (!(error instanceof Error) || error instanceof ApiError || error instanceof NoAnswerError) return false;
  if (error.name === "AbortError") return false;
  if (/failed to fetch|networkerror when|load failed/i.test(error.message)) return false;
  return error.stack?.includes(`${window.location.origin}/_next/`) ?? false;
}
