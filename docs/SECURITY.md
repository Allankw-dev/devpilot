# Security

What DevPilot does today to protect itself and its users, how to check it, and what it does not do
yet. How to report a vulnerability is in the repository's [`SECURITY.md`](../SECURITY.md).

**The threat model is not written yet** (see [`ROADMAP.md`](../ROADMAP.md)). This file lists
controls that exist and have tests; it is not a claim that the system is secure.

## The API's HTTP layer

Implemented in `apps/api/app/core/middleware.py` and tested in `tests/test_http_hardening.py`.

| Header or behavior | Value | Why |
|---|---|---|
| `X-Request-ID` | on every response | see [`OPERATIONS.md`](OPERATIONS.md); a caller's own id is kept only if it is 8 to 64 characters of letters, digits, `.`, `_` or `-` |
| `X-Content-Type-Options` | `nosniff` | browsers must not guess a type for API responses |
| `X-Frame-Options` and `Content-Security-Policy` | `DENY`; `default-src 'none'; frame-ancestors 'none'` | the API returns only JSON, so nothing it sends should load or be framed |
| `Referrer-Policy` | `no-referrer` | |
| `Cache-Control` | `no-store` (an endpoint may set its own) | responses hold private organization data |
| `Strict-Transport-Security` | `max-age=31536000`, only when `ENVIRONMENT=production` | HTTPS isn't available on localhost |

Also:

- **API docs.** `/docs`, `/redoc` and `/openapi.json` are switched off when `ENVIRONMENT=production`.
  In development they work and are exempt from the strict policy, because they load scripts from a CDN.
- **CORS.** Only origins in `CORS_ORIGINS` are allowed, with the methods `GET POST PUT PATCH DELETE
  OPTIONS` and the request headers `Authorization`, `Content-Type` and `X-Request-ID`. A preflight
  asking for anything else gets a 400. `X-Request-ID` is exposed so the browser can read it.
- **Unexpected errors.** The caller gets a JSON 500 naming only the request id. The traceback goes to
  the log. CORS and security headers are still present, so the web app can show the message.
- **Access log.** One line per request: method, path, status and time. Never the query string,
  headers or body, because those can hold tokens. Client IP addresses are not logged either.
- **Database connections** give up after 5 seconds (`DB_CONNECT_TIMEOUT_SECONDS`), so a database
  that is down fails fast.

Controls that already existed (organization scoping, token verification, webhook signatures,
untrusted-input handling, secret scanning, answer checking) are listed in the root `SECURITY.md`.

## The web app's headers

Defined in `apps/web/lib/security-headers.mjs`, applied by `next.config.mjs`, tested in
`tests/security-headers.test.ts`.

| Header | Development | Production |
|---|---|---|
| `X-Content-Type-Options: nosniff` | yes | yes |
| `Referrer-Policy: strict-origin-when-cross-origin` | yes | yes |
| `Permissions-Policy` (camera, microphone, geolocation, payment off) | yes | yes |
| `X-Frame-Options: DENY` | **no** | yes |
| `Strict-Transport-Security` | **no** | yes |
| `Content-Security-Policy-Report-Only` | yes | yes, plus `frame-ancestors 'none'` |

Framing protection is production-only because VS Code's built-in browser shows the page inside a
frame, and HSTS because localhost has no HTTPS.

### The Content-Security-Policy is report-only

It does **not block anything yet**. The browser only lists what it would have blocked in the developer
console (messages starting "Content-Security-Policy-Report-Only"). It was not checked in a real
browser when it was written, so enforcing it blind could have blanked the app.

The policy allows scripts and styles from the app itself plus **inline** scripts, because Next.js
needs them unless every request carries a nonce. Even enforced, it therefore limits where data and
resources can go, but it is only a partial defence against injected scripts. A nonce-based policy is
a later, separate piece of work.

To check it: open the app in a browser, open the console, click through every page (sign in, GitHub
connect, Assistant, Reviews, CI), and look for report-only messages. A clean console means the policy
can be switched on by renaming the header in `securityHeaders()` to `Content-Security-Policy`.

## Audit log and usage limits

- **Audit log.** Member, team, GitHub-connection and AI-work actions are recorded with who did them,
  in the same database transaction as the action. Admins read it on the Team page. Events, guarantees
  and limits: [`AUDIT.md`](AUDIT.md).
- **Usage limits.** Per-person per-minute limits on Ask, reviews and CI analyses, plus an optional
  per-workspace daily cap, are taken *before* any AI call with one atomic database statement, so
  concurrent requests can't get past them. Details: [`USAGE.md`](USAGE.md).

## How to check the headers yourself

With the API running on port 8001 (`curl.exe` is built into Windows):

```powershell
curl.exe -i http://localhost:8001/api/v1/health/live
curl.exe -i -H "X-Request-ID: my-test-0001" http://localhost:8001/api/v1/health/live
curl.exe -I http://localhost:3001/login
```

The first shows the security headers and a generated `x-request-id`; the second shows your own id
echoed back; the third shows the web app's headers (no `X-Frame-Options` in development).

## Tenant isolation in the database (row-level security)

The API already scopes every query to the caller's organization. Row-level security is a second lock
in PostgreSQL itself: even if a route forgets its `WHERE org_id = ...` or mixes up an id, the
database refuses to show or change another organization's rows. The code is `app/db/tenancy.py`,
turned on by migration `0011`.

**How it works.** A request tells the database who it acts for with three settings that last for one
transaction: the organization (`app.org_id`, set once membership is verified), the user
(`app.user_id`, so someone can list their own organizations) and `app.system` (background jobs,
webhooks and migrations, which act across organizations). Each protected table has one policy that
compares its rows to those settings. A setting nobody set reads as NULL, so a request that forgot to
say who it is sees nothing. Tables without their own `org_id` (a review finding, a code chunk) are
visible only if their parent is: finding, review, pull request, repository, installation,
organization.

**What it protects.** 21 tables: everything that holds organization data, including repositories,
pull requests, reviews, code chunks, CI analyses, conversations, memberships, teams, audit logs and
AI usage. Three tables are exempt on purpose and say why in `EXEMPT_TABLES`: `users` (sign-in looks
a user up before any organization is known), `webhook_deliveries` and `rate_counters` (no
organization data). A test fails when a table is added without deciding which list it belongs to.

**It only works if the API connects as an unprivileged role.** PostgreSQL skips every policy for a
superuser and for a role with `BYPASSRLS`, and the stock Docker image's user is a superuser. The
Docker setup now creates one (`devpilot_app`) on first start and `.env.example` sets `DATABASE_ROLE` to it;
for an existing database see [`SELF_HOSTING.md`](SELF_HOSTING.md) step 6. Then check:
`/api/v1/health` shows `row_level_security`: `enforced`, `not_enforced` (the policies exist but this
connection skips them, or the migration has not run) or `not_applicable` (not PostgreSQL).

**What it does not do.**

- It is not a defense against SQL injection or a stolen database login: anyone who can run
  arbitrary SQL can also set the settings. It defends against application bugs.
- Background jobs, webhooks and migrations run in system mode, so for them the code's own scoping
  is the only lock.
- Cross-organization facts cannot be looked up from a request any more. Where the code needed one,
  it now lets a unique index decide (an organization address, a GitHub installation already
  connected elsewhere).
- Measured cost: on 24,000 synthetic code chunks with the HNSW index, the retrieval query took a
  median of about 2 ms with and without the policies, and still used the index. That is one machine
  and a small dataset, not a load test.

## Known limitations

- The web CSP is report-only and allows inline scripts (above).
- There are no rate limits outside the AI features (and indexing isn't limited), and DevPilot does
  not limit sign-in attempts (sign-in happens at Supabase).
- The AI usage limits use fixed windows (up to twice the limit across a boundary), and the workspace
  cap counts requests, not model calls.
- Row-level security applies only if the API connects as an unprivileged database role (`DATABASE_ROLE`); a superuser skips it (above). Jobs and webhooks run in system mode.
- The audit log is not tamper-proof (someone with database access can change it), has no retention
  setting and no export, and records job requests when accepted, not when they finish.
- Only a connection timeout exists on the database; there is no statement timeout.
- Uvicorn's own start-up and error lines are not JSON (the app's lines are).
- Dependency scanning does not run in CI yet; Dependabot covers npm and GitHub Actions only.
- `npm audit` currently reports no findings for the web app (Next 16, Tailwind 4); re-run it
  regularly, since new advisories appear all the time.
