import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const DSN = "https://publickey@o1.ingest.de.sentry.io/42";
const OURS = `${window.location.origin}/_next/static/chunks/app-1a2b.js`;

interface Report {
  exception: { values: { type: string; value: string; stacktrace?: { frames: Record<string, unknown>[] } }[] };
  tags: Record<string, string>;
  [field: string]: unknown;
}

let sent: { url: string; body: string }[];

// Reading Sentry's library from disk the first time is slow on a busy computer; no test should wait for it.
beforeAll(async () => {
  await import("@sentry/browser");
}, 60_000);

beforeEach(() => {
  sent = [];
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: { body: string | Uint8Array }) => {
      const body = typeof init.body === "string" ? init.body : new TextDecoder().decode(init.body);
      sent.push({ url: String(url), body });
      return new Response("{}", { status: 200 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

const load = () => import("@/lib/error-tracking");

function crash(error: Error, script = OURS): Error {
  error.stack = `${error.name}: ${error.message}\n    at RepoList (${script}?dpl=secret-query:1:2345)`;
  return error;
}

/** Everything that reached Sentry, given time to load the library and send. */
async function reports(expected: number): Promise<Report[]> {
  if (expected > 0) await vi.waitFor(() => expect(sent.length).toBeGreaterThanOrEqual(expected), { timeout: 5000 });
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(sent).toHaveLength(expected);
  return sent.map(({ body }) => JSON.parse(body.split("\n")[2]) as Report);
}

describe("trackError", () => {
  it("sends nothing and loads nothing without a DSN", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
    const { trackError } = await load();
    trackError(crash(new TypeError("x is not a function")));
    await reports(0);
  });

  it("reports the kind of error, where it happened and the page's pattern", async () => {
    window.history.replaceState(null, "", "/repositories/0b9f2c1e-6a53-4c0e-9f7e-1f2d3c4b5a69?tab=files");
    const { trackError } = await load();
    trackError(crash(new TypeError("Cannot read properties of undefined (reading 'plan')")));

    const [report] = await reports(1);
    const [error] = report.exception.values;
    expect(sent[0].url).toContain("https://o1.ingest.de.sentry.io/api/42/envelope/");
    expect(error.type).toBe("TypeError");
    expect(error.value).toBe("Cannot read properties of undefined");
    expect(error.stacktrace?.frames.at(-1)).toMatchObject({ filename: OURS, function: "RepoList", lineno: 1, colno: 2345 });
    expect(report.tags).toEqual({ page: "/repositories/[id]" });
  });

  it("sends only the fields it names, and no address, message or visitor", async () => {
    window.history.replaceState(null, "", "/invite?code=query-secret#invite-secret-0123456789");
    const { trackError } = await load();
    trackError(crash(new Error("Could not open acme/private-repo for someone@example.com")));

    const [report] = await reports(1);
    expect(Object.keys(report).sort()).toEqual(
      ["environment", "event_id", "exception", "level", "platform", "request", "sdk", "tags", "timestamp"].sort(),
    );
    expect(report.request).toEqual({ headers: { "User-Agent": navigator.userAgent } });
    expect(report.exception.values[0].value).toBe("(message kept out of Sentry)");
    expect((report.sdk as { settings: unknown }).settings).toEqual({ infer_ip: "never" });
    for (const secret of ["query-secret", "invite-secret", "acme", "someone@", "secret-query"]) {
      expect(sent[0].body).not.toContain(secret);
    }
  });

  it.each(["plan.members.map is not a function", "org is not defined", "Maximum call stack size exceeded"])(
    "keeps a message that is about code: %s",
    async (message) => {
      const { trackError } = await load();
      trackError(crash(new TypeError(message)));
      expect((await reports(1))[0].exception.values[0].value).toBe(message);
    },
  );

  it("drops stack lines that are not our scripts: a message can pretend to be one", async () => {
    window.history.replaceState(null, "", "/repositories/0b9f2c1e-6a53-4c0e-9f7e-1f2d3c4b5a69");
    const error = new Error("Could not read\nopen https://api.github.com/repos/acme/private\nsomeone@/acme/payroll/a.ts:3");
    error.stack =
      `Error: ${error.message}\n    at RepoList (${OURS}:1:2345)` +
      `\n    at inline (${window.location.href}:1:99)\n    at ext (chrome-extension://acme/x.js:1:1)`;
    const { trackError } = await load();
    trackError(error);
    const [report] = await reports(1);
    expect(report.exception.values[0].stacktrace?.frames).toEqual([
      { filename: OURS, function: "RepoList", lineno: 1, colno: 2345, in_app: true },
    ]);
    for (const secret of ["acme", "someone", "0b9f2c1e"]) expect(sent[0].body).not.toContain(secret);
  });

  it.each([
    "Failed to parse URL from https://example.com/?token=abc",
    "someone@example.com is not iterable",
    "ghs_0123456789abcdefghijklmnopqrstuvwxyz is not defined",
    "Cannot use 'in' operator to search for 'detail' in private note about payroll",
    "Cannot create property 'x' on string 'private note'",
    "Invalid currency code : payroll",
    "private note is not a function",
  ])("keeps a message out when it may hold data: %s", async (message) => {
    const { trackError } = await load();
    trackError(crash(new TypeError(message)));
    expect((await reports(1))[0].exception.values[0].value).toBe("(message kept out of Sentry)");
  });

  it("keeps React's error number, which says what went wrong", async () => {
    const { trackError } = await load();
    trackError(crash(new Error("Minified React error #310; visit https://react.dev/errors/310?args[]=acme for more")));
    expect((await reports(1))[0].exception.values[0].value).toBe("Minified React error #310");
  });

  it("passes on the digest that finds a server error in the web server's log", async () => {
    const { trackError } = await load();
    trackError(Object.assign(crash(new Error("hidden")), { digest: "2338472991" }));
    expect((await reports(1))[0].tags).toMatchObject({ digest: "2338472991" });
  });

  it("reports one error once, and stops after five on one page", async () => {
    const { trackError } = await load();
    const same = crash(new TypeError("a is not a function"));
    trackError(same);
    trackError(same);
    for (let i = 0; i < 10; i += 1) trackError(crash(new TypeError(`b${i} is not a function`)));
    await reports(5);
  });

  it("survives a value that is not an error, and Sentry being unreachable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const { trackError } = await load();
    expect(() => trackError("just text")).not.toThrow();
    expect(() => trackError(null)).not.toThrow();
    await reports(0);
  });
});

describe("watchForCrashes", () => {
  let stop: () => void;
  afterEach(() => stop?.());

  function fail(error: unknown) {
    window.dispatchEvent(new ErrorEvent("error", { error, cancelable: true }));
  }
  function reject(reason: unknown) {
    window.dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason }));
  }

  it("reports errors and rejected promises nobody handled", async () => {
    stop = (await load()).watchForCrashes();
    fail(crash(new TypeError("a is not a function")));
    reject(crash(new TypeError("b is not a function")));
    await reports(2);
  });

  it("ignores browser extensions, cancelled requests, lost connections and the API's own answers", async () => {
    stop = (await load()).watchForCrashes();
    const { ApiError, NoAnswerError } = await import("@/lib/api");
    fail(crash(new TypeError("a is not a function"), "chrome-extension://abcdef/content.js"));
    reject(crash(Object.assign(new Error("aborted"), { name: "AbortError" })));
    reject(crash(new TypeError("Failed to fetch")));
    reject(crash(new NoAnswerError(new TypeError("Failed to fetch"))));
    reject(crash(new ApiError("Not a member", 403)));
    fail("Script error.");
    await reports(0);
  });
});
