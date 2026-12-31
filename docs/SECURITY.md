# Security

What DevPilot does today to protect itself and its users, how to check it, and what it does not do
yet. How to report a vulnerability is in the repository's [`SECURITY.md`](../SECURITY.md).

**The threat model is not written yet** (see [`ROADMAP.md`](../ROADMAP.md)). This file lists
controls that exist and have tests; it is not a claim that the system is secure.

## The API's HTTP layer

Implemented in `apps/api/app/core/middleware.py` and tested in `tests/test_http_hardening.py`.

| Header or behavior | Value | Why |
|---|---|---|
| `X-Request-ID` | on every response, CORS preflights included | see [`OPERATIONS.md`](OPERATIONS.md); a caller's own id is kept only if it is 8 to 64 characters of letters, digits, `.`, `_` or `-` |
| `X-Content-Type-Options` | `nosniff` | browsers must not guess a type for API responses |
| `X-Frame-Options` and `Content-Security-Policy` | `DENY`; `default-src 'none'; frame-ancestors 'none'` | the API returns only JSON, so nothing it sends should load or be framed |
| `Referrer-Policy` | `no-referrer` | |
| `Cache-Control` | `no-store` (an endpoint may set its own) | responses hold private organization data |
| `Cross-Origin-Resource-Policy` | `same-origin` | other sites can't embed API responses as images or scripts; the web app's own `fetch()` calls are governed by CORS, not by this |
| `Strict-Transport-Security` | `max-age=31536000`, only when `ENVIRONMENT=production` | HTTPS isn't available on localhost |

Also:

- **API docs.** `/docs`, `/redoc` and `/openapi.json` are switched off when `ENVIRONMENT=production`.
  In development they work and are exempt from the strict policy, because they load scripts from a CDN.
- **CORS.** Only origins in `CORS_ORIGINS` are allowed, with the methods `GET POST PUT PATCH DELETE
  OPTIONS` and the request headers `Authorization`, `Content-Type` and `X-Request-ID`. A preflight
  asking for anything else gets a 400. `X-Request-ID` is exposed so the browser can read it.
  CORS answers preflights itself, so the outermost layer (`RequestIdMiddleware`) gives those their
  request id and security headers.
- **Database errors.** The engine is created with `hide_parameters`, so a failed statement's message
  (which reaches the log) names the statement but never the values sent with it, such as tokens,
  prompts or code. Migrations do the same.
- **Unexpected errors.** The caller gets a JSON 500 naming only the request id. The traceback goes to
  the log. CORS and security headers are still present, so the web app can show the message.
- **Access log.** One line per request: method, path, status and time. Never the query string,
  headers or body, because those can hold tokens. Client IP addresses are not logged either.
- **Database connections** give up after 5 seconds (`DB_CONNECT_TIMEOUT_SECONDS`), so a database
  that is down fails fast, and PostgreSQL cancels any single statement that runs longer than 60
  seconds (`DB_STATEMENT_TIMEOUT_SECONDS`), so one slow query can't hold a connection and its locks.
  Migrations use their own connection without that limit.
- **Request size.** A request body over 1 MB (`MAX_REQUEST_BODY_BYTES`) gets a 413 before any route
  reads it, whether or not it declares its length. The GitHub webhook allows 25 MB
  (`WEBHOOK_MAX_BODY_BYTES`), GitHub's own maximum. Implemented in `BodySizeLimitMiddleware`.
- **Rate limits on every signed-in request.** Each person gets 600 reads and 120 changes a minute
  (`API_READ_RATE_LIMIT_PER_MINUTE`, `API_WRITE_RATE_LIMIT_PER_MINUTE`; 0 turns one off), on top of
  the AI limits in [`USAGE.md`](USAGE.md). The slot is taken only after the token checks out, so
  nobody can use up someone else's budget. A refused request gets a 429 with `Retry-After`.
- **Settings that are only fit for a laptop.** With `ENVIRONMENT=production` the API refuses to start,
  and says which setting to fix (never its value), when any of these hold: a `CORS_ORIGINS` entry
  that is `*` or not `https://`; `LOG_LEVEL=DEBUG`; `SUPABASE_URL` missing or not `https://`; no
  `DATABASE_ROLE`; a database password that is missing or well known (`devpilot`, `postgres`...); a
  `GITHUB_WEBHOOK_SECRET` under 20 characters; the statement timeout turned off. Outside production
  a `*` origin is logged as a warning. Implemented in `Settings.unsafe_settings()`.
- **Form fields.** Every field has a length limit and every number a range. Names (workspace, team)
  also refuse control characters and text-direction characters, which can make a name in the audit
  log display as something else. Free text (questions, searches) keeps line breaks but refuses other
  control characters, and query-string filters (`?q=`, `?path=`) must be one line. Before, a NUL
  character in a search box reached PostgreSQL and came back as a 500.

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
| `Cross-Origin-Opener-Policy: same-origin` | yes | yes |
| `X-Frame-Options: DENY` | **no** | yes |
| `Strict-Transport-Security` | **no** | yes |
| Content-Security-Policy | report-only | **enforced**, plus `frame-ancestors 'none'` |
| `X-Powered-By` | not sent | not sent |

Framing protection is production-only because VS Code's built-in browser shows the page inside a
frame, and HSTS because localhost has no HTTPS.

### The Content-Security-Policy

**Enforced in production since December 2026.** Before switching it on, a production build
(`next build` and `next start`) was opened in a real browser, signed in, against a real workspace.
These pages were visited, and the console showed no policy messages:

- the landing and sign-in pages;
- the dashboard, repositories, code reviews, CI, assistant, search, analytics, team, integrations and
  settings;
- a repository's page and a code review's page.

The sign-in form itself was not submitted (the session already existed), and a CI run's own page was
not opened (that workspace had none).

In development it stays report-only, because development tooling changes often and a blocked script
would blank the page.

The policy allows scripts and styles from the app itself plus **inline** scripts, because Next.js
needs them unless every request carries a nonce. It therefore limits where data and resources can go
more than it stops injected scripts. Against injected scripts the main defence is that untrusted text
(repository content, model answers) is only ever rendered as React text, which React escapes, and
React 19 refuses `javascript:` links; `tests/xss-guards.test.tsx` checks both. A nonce-based policy is
later work.

**Paddle (billing).** With `NEXT_PUBLIC_BILLING_PROVIDER=paddle` at build time, the policy also allows
`https://cdn.paddle.com` for scripts, Paddle's checkout frames (`https://buy.paddle.com`,
`https://sandbox-buy.paddle.com`) and `https://*.paddle.com` for connections, and the Payment Request
API for those frames only. Without the setting none of this is added. **This has not been checked in a
browser yet**; see [`BILLING.md`](BILLING.md) before relying on it in production.

**Sentry (crash reports).** With `NEXT_PUBLIC_SENTRY_DSN` at build time, the policy also allows connections to that
address's origin, and nothing else.

**Vercel's visit counters** (only on the live site at Vercel) load from the app's own address and report to it, so the policy needs nothing for them. Checked
in a browser in December 2026 with Vercel's own scripts behind a stand-in for its network: nothing was blocked, no cookie was set, and none of the secrets put
into the addresses of an invitation, a repository, a search and the sign-in page were in a report ([`MARKETING.md`](MARKETING.md#counting-visits)).

**If you add anything loaded from another site** (an image host, a font CDN, an analytics script), add
its origin to `contentSecurityPolicy()` in `apps/web/lib/security-headers.mjs` and check the pages in a
browser again; otherwise production will block it.

## Audit log and usage limits

- **Audit log.** Member, team, GitHub-connection and AI-work actions are recorded with who did them,
  in the same database transaction as the action. Admins read it on the Team page. Events, guarantees
  and limits: [`AUDIT.md`](AUDIT.md).
- **Usage limits.** Per-person per-minute limits on Ask, reviews and CI analyses, plus an optional
  per-workspace daily cap, are taken *before* any AI call with one atomic database statement, so
  concurrent requests can't get past them. Details: [`USAGE.md`](USAGE.md).
- **Invitations.** Joining needs the link's secret (sent after `#`, so never in a server log; only
  its SHA-256 is stored) *and* an account signed in with the invited address, which row-level
  security also enforces. Links expire, and inviting is rate-limited per admin and per workspace.
  This relies on Supabase's "Confirm email" being on in production. Details:
  [`INVITATIONS.md`](INVITATIONS.md).
- **Payments.** DevPilot never sees card details: Paddle's checkout takes them. Each checkout is
  stamped with the workspace id on the server, and a plan changes only when a Paddle webhook with a
  valid `Paddle-Signature` (HMAC-SHA256, timestamp within 5 minutes) arrives. The signature is checked
  before the body is parsed, repeats and out-of-order events are dropped, and only the event type and
  outcome are logged. Only admins and owners can start a checkout, change plan or open the billing
  portal. Details: [`BILLING.md`](BILLING.md).

## How to check the headers yourself

With the API running on port 8001 (`curl.exe` is built into Windows):

```powershell
curl.exe -i http://localhost:8001/api/v1/health/live
curl.exe -i -H "X-Request-ID: my-test-0001" http://localhost:8001/api/v1/health/live
curl.exe -I http://localhost:3001/login
```

The first shows the security headers and a generated `x-request-id`; the second shows your own id
echoed back; the third shows the web app's headers (no `X-Frame-Options` in development).

## Who can call what

Every route except the health probes and the GitHub and Paddle webhooks needs a signed-in user, and every route
under `/orgs/{org_id}` checks that the caller belongs to that workspace (others get a 404, so workspace
ids don't leak). Changing anything needs at least the member role (viewers only read), and admin work
(members, invitations, teams, the GitHub connection, the audit log, the AI connection test, workspace
settings) needs admin; deleting a workspace needs the owner. Two routes any member may call on purpose: deleting
one's own conversation, and leaving a workspace (removing someone else is checked inside). Accepting
an invitation (`POST /invitations/accept`) needs only a signed-in user, since the person isn't a
member yet; the invitation itself is the permission.

`tests/test_security_hardening.py` walks every route and fails if a new one breaks these rules, so a
route can't ship unguarded by accident.

Sign-in itself is Supabase's: DevPilot never sees or stores a password (Supabase stores them hashed).
The API checks each token's signature against Supabase's published keys, pins the algorithm (so `none`
or an RS256/HS256 mix-up is refused) and requires the expiry, subject, audience and issuer.

## Secrets and dependencies

- **No credentials in the repository.** A test scans every tracked file (except tests, which hold
  deliberately fake ones, and lockfiles) with the same patterns the indexer uses to keep secrets away
  from the model, and names the file and line, never the value. `.env`, `.env.*`, `*.pem` and `*.key`
  are ignored by git and kept out of both Docker images.
- **API keys stay on the server.** They are `SecretStr` settings, so they never appear in logs or
  error messages. The web app reads only `NEXT_PUBLIC_*` values, all of them public (the API's address,
  Supabase's address and publishable key, the product name and links).
- **Workspaces' own AI keys** (`docs/AI.md`) are the only secrets the database holds. They are encrypted with
  `SECRETS_ENCRYPTION_KEY`, which is not in the database, and bound to their workspace and provider. Only admins
  can add, replace or remove one, and no route returns any part of one. Someone with both the database and that
  setting can read them.
- **Crash reports hold no data.** If error tracking is on, a report to Sentry is built from a fixed list of fields; messages,
  variables, addresses, headers, bodies and people stay out ([`ERROR_TRACKING.md`](ERROR_TRACKING.md)).
- **Refused requests don't echo.** The API's validation errors name the field and the problem but leave out what
  was sent, because it may be a secret.
- **Dependency audits** run on GitHub (`.github/workflows/security.yml`): `pip-audit` on the API's lock
  file and `npm audit` on the web app's, on every change to them and weekly. Dependabot proposes
  updates weekly for the web app, the API (minor and patch only; majors are moved by hand), GitHub
  Actions and the Docker base images.

## Tenant isolation in the database (row-level security)

The API already scopes every query to the caller's organization. Row-level security is a second lock
in PostgreSQL itself: even if a route forgets its `WHERE org_id = ...` or mixes up an id, the
database refuses to show or change another organization's rows. The code is `app/db/tenancy.py`,
turned on by migration `0011`.

**How it works.** A request tells the database who it acts for with three settings that last for one
transaction: the organization (`app.org_id`, set once membership is verified), the user
(`app.user_id`, so someone can list their own organizations) and `app.system` (where no single
organization applies yet: a background job until it has claimed its work, webhooks and
migrations; see below). Each protected table has one policy that
compares its rows to those settings. A setting nobody set reads as NULL, so a request that forgot to
say who it is sees nothing. Tables without their own `org_id` (a review finding, a code chunk) are
visible only if their parent is: finding, review, pull request, repository, installation,
organization.

**What it protects.** 23 tables: everything that holds organization data, including repositories,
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
- Background jobs act for one organization once they have claimed their work. Indexing, reviews,
  CI analyses and GitHub syncs start in system mode (a job has to read its own row to learn whose
  work it is), then narrow their session to that organization (`act_for_org`, looked up in
  `app/services/job_scope.py`), so the policies hold for the rest of the job;
  `tests/test_job_isolation.py` checks each of them on PostgreSQL.
- System mode stays where no single organization applies: each job's claim and lookup, GitHub
  webhooks (an event names an installation, and finding its organization means looking across all
  of them), AI usage records (written by their own session with an explicit organization) and
  migrations. For these the code's own scoping is the only lock.
- Cross-organization facts cannot be looked up from a request any more. Where the code needed one,
  it now lets a unique index decide (an organization address, a GitHub installation already
  connected elsewhere).
- Measured cost: on 24,000 synthetic code chunks with the HNSW index, the retrieval query took a
  median of about 2 ms with and without the policies, and still used the index. That is one machine
  and a small dataset. Load and attack checks are in [`CHECKS.md`](CHECKS.md).

## Known limitations

- The web CSP allows inline scripts (above), and is report-only in development.
- Rate limits are per person, not per network address: unauthenticated requests (health probes, the
  webhook, bad tokens) aren't counted. Put per-address limits in the reverse proxy in front of the
  API. DevPilot does not limit sign-in attempts; sign-in happens at Supabase, which limits them.
- All limits use fixed windows (up to twice the limit across a boundary), and the workspace AI cap
  counts requests, not model calls.
- Row-level security applies only if the API connects as an unprivileged database role
  (`DATABASE_ROLE`); a superuser skips it (above). GitHub webhooks, each job's claim step and AI
  usage records still run in system mode (above).
- The audit log is not tamper-proof (someone with database access can change it), has no retention
  setting and no export, and records job requests when accepted, not when they finish.
- Uvicorn's own start-up and error lines are not JSON (the app's lines are).
- Redis has no password; Docker publishes it on this machine's loopback address only. Add one (and a
  TLS connection) before Redis is reachable from anywhere else.
- `npm audit` and the API's tests are run before every update; `pip-audit` runs only on GitHub.
