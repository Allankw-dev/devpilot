/** Loaded on the first crash only (see `error-tracking.ts`): sends one error to Sentry. */
import {
  BrowserClient,
  defaultStackParser,
  type ErrorEvent,
  makeFetchTransport,
  Scope,
} from "@sentry/browser";

const MESSAGE_KEPT_OUT = "(message kept out of Sentry)";
/**
 * What browsers themselves say about broken code. Only the matched part is sent: other wordings, and the
 * rest of these, can quote what was on the page ("Cannot use 'in' operator to search for 'x' in <text>").
 */
const ABOUT_CODE = [
  /^[\w$.]{1,30} is not (a function|a constructor|defined|iterable)$/,
  /^Cannot (read|set) properties of (undefined|null)/,
  /^(undefined|null) is not an object/,
  /^Maximum call stack size exceeded$/,
  /^Minified React error #\d+/,
];

let scope: Scope | undefined;

export function send(error: Error, dsn: string): void {
  scope ??= connect(dsn);
  scope.captureException(error, { originalException: error });
}

/** A client of our own instead of Sentry.init(), which would also record clicks, requests and page views. */
function connect(dsn: string): Scope {
  const client = new BrowserClient({
    dsn,
    environment: process.env.NODE_ENV,
    transport: makeFetchTransport,
    stackParser: defaultStackParser,
    integrations: [],
    dataCollection: { userInfo: false }, // also tells Sentry not to store the visitor's IP address
    sendClientReports: false,
    beforeSend: (event, hint) => onlySafeFields(event, hint.originalException),
  });
  const own = new Scope();
  own.setClient(client);
  client.init();
  return own;
}

/** A new report with only the fields named here, so nothing else can slip through. */
function onlySafeFields(event: ErrorEvent, error: unknown): ErrorEvent {
  const tags: Record<string, string> = { page: pagePattern(window.location.pathname) };
  const digest = (error as { digest?: unknown } | undefined)?.digest;
  if (typeof digest === "string" && /^\d{1,20}$/.test(digest)) tags.digest = digest;
  const ourScripts = `${window.location.origin}/_next/`;
  return {
    type: undefined, // Sentry's name for an error, as opposed to a trace
    event_id: event.event_id,
    timestamp: event.timestamp,
    platform: event.platform,
    level: event.level,
    environment: event.environment,
    sdk: event.sdk,
    tags,
    request: { headers: { "User-Agent": navigator.userAgent } },
    exception: {
      values: event.exception?.values?.map(({ type, value, stacktrace }) => ({
        type,
        value: safeMessage(value),
        stacktrace: {
          // Only our own scripts. A stack can also name the page's address, a browser extension, or a
          // line of the error's message that looks like a place in code.
          frames: stacktrace?.frames
            ?.filter((frame) => frame.filename?.startsWith(ourScripts))
            .map((frame) => ({
              filename: frame.filename?.replace(/[?#].*$/, ""),
              function: frame.function,
              lineno: frame.lineno,
              colno: frame.colno,
              in_app: frame.in_app,
            })),
        },
      })),
    },
  };
}

function safeMessage(message = ""): string {
  for (const wording of ABOUT_CODE) {
    const said = wording.exec(message);
    if (said) return said[0];
  }
  return MESSAGE_KEPT_OUT;
}

/** `/repositories/0b9f…` becomes `/repositories/[id]`: only plain words of our own routes stay. */
function pagePattern(path: string): string {
  return path.replace(/[^/]+/g, (part) => (/^[a-z-]{1,24}$/.test(part) ? part : "[id]"));
}
