# Changelog

All notable changes are listed here, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/). There are no tagged releases yet, so
everything sits under Unreleased. Day-by-day detail and test numbers are in
[`docs/DEVELOPMENT_LOG.md`](docs/DEVELOPMENT_LOG.md).

## [Unreleased]

- **Short problems no longer fail a job.** Without a worker (`JOB_BACKEND=inline`, the free hosting setup) a rate limit or an outage
  failed a review, CI analysis or index at once; the API now tries again after 1, 2 and 4 minutes, as a worker already did.
  Downloads from GitHub (repository snapshots, CI logs) are tried three times instead of once. When an AI provider asks for a
  wait of more than 20 seconds, DevPilot no longer asks again too early, which could use up a free key's daily limit.
- **Every list comes in pages.** Repositories, members, invitations, teams and team members were returned whole; the API now
  gives at most 100 at a time (`limit`, `offset`), in a fixed order. The web app fetches further pages itself, so its search,
  filters and menus still cover everything. A test fails if a new list has no limit.
- **Fewer free hours used online**: in the free setup the web app now runs at Vercel (`apps/web/vercel.json`) and only the API at
  Render, whose free services share 750 hours a month. The system status no longer asks the API every 30 seconds, which kept
  it awake while a page was open; it asks when the page opens and when someone comes back to it.
- **Crash reports to Sentry** (`docs/ERROR_TRACKING.md`), off until `SENTRY_DSN` and `NEXT_PUBLIC_SENTRY_DSN` are set. A report says
  what kind of error happened and where in the code, with the request id; messages, code, prompts, tokens, addresses and
  people are never in it. A page that crashes now shows an error page with **Try again** instead of the browser's blank one.
- **SQLAlchemy 2.1.10**, IBM Plex Mono 6.0.1 (WOFF2 files only, the same characters) and anthropic 2.25.0. The queries are
  unchanged; a few computed columns now state their type for mypy.
- **Dependency updates**: FastAPI 0.168.0, SQLAlchemy 2.0.58, google-genai 3.12.0, anthropic 2.23.0, ruff 0.17.8 and
  pytest 9.2.0 (8.4.2 had a known vulnerability; it is a test tool and not in the app's image); supabase-js 2.121.0,
  eslint-config-next 16.5.3, jsdom 31.3.0 and user-event 14.6.15; checkout and setup-node 7 in CI. The Python ones are now
  in the files the app installs from: merging Dependabot's own pull request for FastAPI had changed nothing.
- **A free way to put DevPilot online** (`docs/DEPLOY_RENDER_FREE.md`): `render.free.yaml` runs the web app and the
  API on Render's free plan, with the database at Neon's free plan. There is no free worker, so the API runs the
  background jobs itself, and it prepares the database each time it starts (`python -m app.serve`), because free
  services have no pre-deploy step. Meant for showing DevPilot to a few developers: services sleep when unused.
- **Load and security checks** (`docs/CHECKS.md`): one script runs many signed-in people at once, looks for secrets and known
  vulnerabilities, tests workspace isolation on PostgreSQL and attacks the API with OWASP ZAP. It uses a throwaway copy
  with made-up data.

- **A getting-started page** (`docs/GETTING_STARTED.md`) for developers invited to a server: from signing in to a first
  review, and where their code goes.

- **A browser tab icon**: the same mark as in the app. Tabs and bookmarks showed a blank page symbol.

- **Advice to add a second AI provider.** A free key can be used up after a few reviews. The AI keys section, the
  "quota is used up" message and the guides now say that a key from another provider keeps reviews and CI analysis going.

- **Review score** (`docs/REVIEW_SCORE.md`): how many known bugs the AI review catches, and how often it finds
  fault with good code, on 30 example changes written for it. Fixed rules decide, and every miss and false alarm
  is published. `python -m review_score` runs it with your own AI provider.

- **A workspace without an AI key is told so up front.** The dashboard, code reviews, CI/CD, the assistant and code
  search show a short notice: an admin gets a link to add a key, a member is asked to tell one.

- **Run it on one server, free on Oracle Cloud** (`docs/DEPLOY_SERVER.md`): `infra/server` puts the whole app on a small
  Ubuntu server with automatic HTTPS on one address. One command updates it, the database is backed up every night,
  encrypted and sent off the server, and a backup can be tried and restored. The server has no AI key; each workspace
  adds its own. The existing `docker-compose.yml` is unchanged.

- **Workspaces can bring their own AI keys** (`docs/AI.md`, "Workspace keys"): under **Integrations** an admin adds
  a key for Gemini, Anthropic, Groq, OpenRouter or several of them, chooses which is used first, and the others step
  in when it has reached its limit. A key is tried before it is saved, stored encrypted and never shown again. A
  workspace with a key of its own never uses the server's. Needs the new setting `SECRETS_ENCRYPTION_KEY` and
  migration 0020; without the setting nothing changes.

- **Dependency map without AI** (`docs/INDEXING.md`): indexing now builds the dependency map first, from import
  statements, and saves it whole before the AI provider is contacted. Dependencies, Impact, the merge brief and
  posting it keep working with no AI key, a spent quota or a used-up daily limit; starting an index is no longer
  refused for those reasons. The Overview tab shows the map and AI search separately. Needs migration 0019.

- **Post the merge brief to GitHub** (`docs/REVIEWS.md`): a member can put a pull request's brief on GitHub as one
  comment, after reading the exact text and confirming it. Off until an admin allows it for the repository, and
  the first thing DevPilot can write to GitHub: the app then needs **Pull requests: Read and write**
  (`docs/GITHUB.md`). Everyday GitHub tokens are now reduced to reading. New setting
  `BRIEF_COMMENT_RATE_LIMIT_PER_MINUTE`. Needs migration 0018.

- **Merge brief** (`docs/REVIEWS.md`): the first thing on a pull request's page is now which files to look at
  first and why, from the review's findings and the impact below, by fixed rules anyone can check. No AI
  request, and never a verdict that a change is safe.

- **Impact of a pull request** (`docs/REVIEWS.md`): **Show impact** lists the files that depend on each
  changed file and the changed files no test reaches, from the import statements already stored while
  indexing. No AI request, nothing stored. What can't be checked is shown as unknown, never as zero.

- **Automatic pull request reviews** (`docs/REVIEWS.md`): an admin can turn them on for a repository,
  off by default. Opening, reopening or marking a pull request ready starts a review, and so do new
  commits, which replace a review still running on the old ones. Drafts are skipped, and code that has
  already been reviewed isn't reviewed again. Each review uses one of the workspace's daily AI
  requests. Nothing is posted to GitHub. Needs migration 0017.

- **Deploying to Render** (`docs/DEPLOY_RENDER.md`): `render.yaml` describes the web app, API,
  worker, Key Value and PostgreSQL 16 in Frankfurt, private database and Redis, secrets in a
  dashboard-made group so none are in the repository. Before each API deploy,
  `python -m app.db.prepare` creates the unprivileged database role if it is missing, then
  migrates. Tests check every setting name in `render.yaml` and the guide against the API's
  settings. Not yet deployed to Render.

- **Email invitations** (`docs/INVITATIONS.md`): admins invite people by email address from the Team
  page, and everyone, existing users included, joins only by accepting:
  - the link carries a one-time secret in its `#` part; only its SHA-256 hash is stored. Accepting
    needs that secret and a signed-in account with the invited address, so a forwarded link is useless
    to anyone else. Links last `INVITATION_EXPIRY_DAYS` (7);
  - invite again to send a new link (the old one stops working) or change the role, withdraw an
    invitation, or copy the link when email isn't set up;
  - email goes out over SMTP (`SMTP_HOST` and friends; the guide uses Resend). If sending fails, the
    invitation is still saved and the admin sees why and can copy the link;
  - pending invitations hold a place under the plan's member limit, and accepting checks it again;
  - limits: `INVITE_RATE_LIMIT_PER_MINUTE` (10) per admin and `INVITE_ORG_DAILY_LIMIT` (50) per
    workspace; new table `invitations` (migration 0016) under row-level security, where a person can
    also see invitations sent to their own address; four audit actions
    (`invitation.created`, `.resent`, `.revoked`, `.accepted`);
  - a new `/invite` page in the web app that accepts the link, or asks you to sign in first.
- **Plans and billing through Paddle** (`docs/BILLING.md`), off until `BILLING_PROVIDER=paddle`:
  - Free ($0; 3 members, 1 indexed repository, 100,000 AI tokens and 30 AI requests a day), Starter
    ($29 a month or $290 a year; 5, 5, 300,000, 300) and Team ($99 a month or $990 a year; 15, 25,
    1,000,000, 1,500). Limits are settings; prices live in Paddle;
  - a **Plan and billing** card in Settings: current plan and status, today's AI use against the
    plan, and Upgrade, Switch and Manage billing (Paddle's checkout and customer portal) for admins;
  - `POST /webhooks/paddle` with signature, timestamp, repeat and ordering checks; a new
    `subscriptions` table (migration 0015) under row-level security;
  - plan limits on adding members and on indexing new repositories (402), and the plan's daily
    request cap and token budget in place of the global settings;
  - three audit actions: `billing.checkout_started`, `billing.plan_change_requested`,
    `billing.subscription_changed`.
- **AI cost controls** (`docs/USAGE.md`), both off until set:
  - a daily **token budget** per workspace (`AI_ORG_DAILY_TOKEN_LIMIT`), indexing included. Each
    provider call reserves its estimated tokens atomically before it runs and is corrected to the
    real count afterwards; a spent budget is a 429 (or a stopped job) that says it resets at
    midnight UTC;
  - a **cap on simultaneous AI calls** across every server and worker (`AI_MAX_CONCURRENT_CALLS`,
    `AI_CALL_WAIT_SECONDS`), held in Redis with leases that expire if a worker dies. A request that
    finds no free slot in time gets a 503 with `Retry-After`; a job tries again later.

- **Task history** (`docs/TASK_HISTORY.md`): a page listing every issue plan, test draft and docs
  draft that ran in the workspace, with who ran it, on what file or issue, when, how long it took,
  and whether it finished (or the app's message when it failed). Filters for kind, repository,
  your own and failed tasks. Never holds the plans or drafts. New table `ai_tasks` (migration 0014),
  protected by row-level security.
- **Documentation drafts** (`docs/DOC_GENERATION.md`): a **Draft docs** button in the file viewer
  drafts an overview and doc comments for a source file in its language's style, citing its lines.
  Never stored, nothing written to GitHub. The server finds each name's line in the file itself,
  checks that every comment is only a comment (Python docstrings are parsed, not run), and hides
  credential-looking lines. Its own rate limit (`DOC_DRAFT_RATE_LIMIT_PER_MINUTE`, 5) and the
  workspace daily cap apply.
- **Test drafts** (`docs/TEST_GENERATION.md`): a **Draft tests** button in the file viewer drafts
  one test file for a source file, citing its lines. Never run, never stored, nothing written to
  GitHub. The server checks citations, the names it claims to test, the suggested location and
  Python syntax (parsed, not run), and points out calls that start programs, delete files, reach
  the network or read environment variables. Its own rate limit (`TEST_DRAFT_RATE_LIMIT_PER_MINUTE`,
  5) and the workspace daily cap apply.
- **Security pass** (`docs/SECURITY.md`):
  - a rate limit on every signed-in request (600 reads and 120 changes per person per minute), and
    `Retry-After` on every 429;
  - a request body limit (1 MB; 25 MB for the GitHub webhook);
  - a 60-second statement timeout on database connections;
  - a production start-up check that refuses unsafe settings (http origins, `*`, DEBUG logging, a
    default database password, no `DATABASE_ROLE`, a short webhook secret) and names them;
  - `Cross-Origin-Resource-Policy` on the API, and `Cross-Origin-Opener-Policy` on the web app;
  - `POSTGRES_PASSWORD` in `.env` sets the Docker database's password;
  - Dependabot for the API's Python packages;
  - tests that every route is guarded, that no tracked file holds a credential, and that untrusted
    text can't become markup or a `javascript:` link.
- A **Files** tab on each repository: browse the default branch's folders, find a file by part of its path,
  and open it as text with line numbers. Read live from GitHub and never stored. Credential files are never
  read, and credential-looking lines are hidden (`docs/FILES.md`).
- Changed files on the review page: **Show changed files** reads the pull request's diff from GitHub and
  shows each file with old and new line numbers, the review's findings marked on their lines. Nothing is
  stored; lines that look like credentials are hidden, and very large pull requests are capped with a link
  to GitHub (`docs/REVIEWS.md`).
- Follow-up questions on the Assistant page: a new question in a conversation takes the last three questions
  and answers along, so "and where is it tested?" works. They are context only: answers still cite just the code
  found for them, earlier citation numbers become file references, and the code search adds the previous
  question. `ASK_FOLLOW_UP_TURNS` (0 turns it off) and `ASK_FOLLOW_UP_MAX_CHARS` (`docs/ASK.md`).
- Issue planning: a **Plan** button on each issue in a repository's Issues tab (members and above). DevPilot reads
  the issue, finds the related indexed code and shows a plan: summary, steps, risks and open questions, with
  checked citations that link to the exact indexed lines, and a **Copy as Markdown** button. Read-only: nothing
  is posted to GitHub or stored. Credential-looking lines of the issue never reach the model. New settings
  `ISSUE_PLAN_RATE_LIMIT_PER_MINUTE`, `ISSUE_PLAN_MAX_BODY_CHARS`, `ISSUE_PLAN_MAX_OUTPUT_TOKENS`
  (`docs/PLANNING.md`).
- Docker images for the API (which also runs the worker and migrations) and the web app, and
  `docker compose --profile app up -d --build --wait` for the whole stack: migrations run first, then the API,
  a worker and the web app. Images run as unprivileged users, the API installs hash-checked runtime
  dependencies only (`requirements.runtime.lock`), and base images are pinned by digest. CI builds both images;
  Dependabot proposes base-image updates.

### Changed

- **Package updates**: fastapi, httpx, httpx2, google-genai and anthropic in the API; TypeScript 6,
  lucide-react 1 and jest-dom 8 in the web app. The API's are in `requirements.lock`, which the app installs from:
  Dependabot's own pull requests change only `uv.lock`, so merging one updates nothing (`docs/VERSIONS.md`).

- **The Render guide no longer puts an AI key on the server** (`docs/DEPLOY_RENDER.md`): each workspace brings its own, so
  people who sign up can't spend the operator's quota. A server that already has a key keeps working as before.

- **Simpler code where it was hardest to follow**: the Groq and OpenRouter adapter, the search for import circles,
  indexing failures, the reading of failed CI jobs and the choice of what a review reads are split into small functions. They give
  the same results as before.
- **`DATABASE_URL`'s built-in default no longer contains a password.** Docker Compose and `.env.example` set it
  as before.

- **`DATABASE_URL` accepts `postgresql://` and `postgres://`** (what Render and other hosts give
  out); they are read as `postgresql+psycopg://`.
- **The web image takes `NEXT_PUBLIC_BILLING_PROVIDER` as a build argument.** Before, an image
  built from `apps/web/Dockerfile` always had billing off and Paddle missing from its CSP.
- **Adding a member directly is gone.** `POST /orgs/{org_id}/members` (add an existing user by email)
  was removed; people join only through an invitation they accept.
- **TypeScript is back on 5.9.3.** The Dependabot update to 7.0.2 broke `npm ci` in the web Docker
  image (eslint-config-next accepts TypeScript below 6.1) and `npm run lint`. Dependabot now skips
  TypeScript 6.1 and later until the lint tooling supports it.
- **Starting an index takes AI usage slots.** Indexing makes embedding calls but was not limited.
  Starting one now counts against a per-person limit (`INDEX_RATE_LIMIT_PER_MINUTE`, 5) and the
  workspace's daily AI request cap (`AI_ORG_DAILY_REQUEST_LIMIT`), like a review or a CI analysis.
- **Background jobs act for one workspace.** Indexing, reviews, CI analyses and GitHub syncs used to
  run in system mode from start to finish, protected only by their own queries. Each now claims its
  work, looks up which workspace it belongs to and narrows its database session to that workspace,
  so PostgreSQL row-level security applies to the rest of the job as it does to a web request
  (`app/services/job_scope.py`, `act_for_org` in `app/db/tenancy.py`). GitHub webhooks stay in
  system mode by design. No migration and no new setting.
- **Docker reads the GitHub App key file.** Compose mounts the file named by
  `GITHUB_APP_PRIVATE_KEY_PATH` in `.env` (a Windows path is fine) read-only into the API, worker
  and migration containers, so the Files tab, drafts, indexing and reviews work in Docker without
  copying the key into `.env`. An inline `GITHUB_APP_PRIVATE_KEY` still wins. A key path that
  isn't a file now counts as a missing setting instead of failing every GitHub call.
- The web app's Content-Security-Policy is now **enforced** in production, after a production build
  was checked page by page in a browser with no blocks (still report-only in development), and it no
  longer sends `X-Powered-By`.
- Code search and the AI connection test now take an AI usage slot first, like every other AI
  feature; code search also counts toward the daily workspace cap.
- Updated within the same major versions: Next 16.5.1, supabase-js, TanStack Query, Recharts,
  Vitest; uvicorn, pydantic, psycopg, ruff and others (`docs/VERSIONS.md`). Removed two unused web
  packages (`@vitest/coverage-v8`, a direct `postcss`).

- A new look, "drafting paper": a cool blue-grey page with graphite text and an ink sidebar in place of
  the warm cream; larger serif page titles; light, tabular big figures; crisper panels and buttons. The
  analytics summary is now one strip like the dashboard's, and the landing page drops an all-caps label
  and numbering that implied a sequence. Every text pair still meets 4.5:1 (`docs/DESIGN.md`).

- The sign-in page's "Supabase isn't configured" message also says what to do when running in Docker (put the
  settings in the root `.env` and rebuild the web image), not only for the dev server.
- PostgreSQL and Redis from `docker compose up` now listen on this machine only (`127.0.0.1` and `::1`). They were reachable from your
  network, and Redis has no password.

- **Wrong links in "what can this change break"**: in a Python package, `import logging` or `import typing` was taken for the
  package's own file of that name, so files that have nothing to do with a change were listed under it. And an import of a
  missing file of the repository's own package was counted as an outside package; it now says "file not found".
- **Fewer false alarms in code reviews**: the AI wasn't told which unchanged lines a diff leaves out, so it could call
  a class undefined that was defined just above. Those lines are now named, and the review is asked to report only what
  can really go wrong. The review score also says which model really answered.
- **The API could freeze when many requests arrived together**: each held a database connection while waiting for a second
  one, so with 100 people at once half of the requests failed after 30 seconds. Requests now take turns, and some
  connections stay free.
- **Search text was written to the API container's log**: uvicorn's own access line, which holds the whole address, was still on.
- **Docker images**: they now include Debian's security fixes, and the web image no longer ships `npm`, which it never used.
- **A change nobody read is no longer called "low risk"**: a pull request with only lockfiles, generated or binary
  files has nothing the review can read. It now says "Not reviewed" everywhere instead of "low risk, no problems
  found", including for reviews that are already stored. One that adds only
  a file that usually holds credentials, such as a `.pem` key, is now rated "medium", as the guide always said.
- **Automatic reviews and late events**: GitHub doesn't always deliver events in order. One that arrived late could
  review the same code again and spend another AI request. It now starts a review only for a pull request that has
  none yet, or for a commit that hasn't been reviewed.
- **The database and Redis start again with Docker**: after a PC or Docker restart the app came back without them and
  every request failed.
- **Code reviews on a narrow window**: the buttons squeezed the title into a thin column. They now move below it.
- **Screen readers**: a pull request's changed lines now say their line number and whether they were added or removed,
  and the workspace list works the way it is announced.

- **Reviews marked out of date too easily**: a comment or a label on a pull request made its review look old, and
  reviewing again spent another AI request on the same code. The commit now decides when it is known.
- **Review findings on a phone**: a long file path pushed the whole page sideways. It now wraps.
- **A sync could delete repositories.** A sync reads at most 1,000 repositories from GitHub, and it
  deleted every stored repository it hadn't seen, along with its index, reviews and CI data. So an
  installation with more than 1,000 lost the rest on every sync. Repositories are now removed only
  after a complete listing; otherwise the sync keeps them and says the listing was cut short.
- **A sync job delivered twice ran twice.** A sync started from the API skipped the claim step, so
  a duplicate delivery from the queue ran a second sync, possibly at the same time. The job now
  takes over the API's claim by its stamp, which only one delivery can do.
- **Database errors could log the values sent.** The engine now hides bound parameters in error
  messages, so tokens, prompts and code never reach the log that way.
- **A webhook signature with non-ASCII characters caused a 500.** It is now refused with a 401.
- **Ask failed on PostgreSQL after a dependency-graph read failed.** The failed read aborted the
  request's transaction, so the citation lookup after it failed too. The read now runs in a
  savepoint, and the question is answered without the graph, as intended.
- **Audit rows for index, review and CI requests were written in a second transaction**, after the
  job was queued, so a failure in between left a job with no audit entry. They now commit with the
  reservation. A request whose job could not be queued (Redis down) is still in the audit log; its
  run shows the failure.
- **CORS preflight responses had no `X-Request-ID`** (CORS answers them before the request-id
  layer). They now carry one, with the security headers.
- **Parts of a private key could reach the AI model.** Only a key's `BEGIN` line was caught where
  text was checked line by line, so a key's body went through in review diffs, in a CI log tail
  that started inside a key, and in indexed chunks when the chunker cut a key in two. One check
  (`secret_lines` in `app/services/indexing/secretscan.py`) now reads the text as a whole and
  withholds a key from its first line to its last, and recognises a key's body even without its
  first line. CI log lines are checked before they are shortened (shortening first could hide a
  password). Pull request titles and descriptions in reviews, and issue titles in plans, are now
  checked too. Files with a withheld line are indexed again once, so chunks stored before this fix
  are replaced. No migration and no new setting.
- A control character such as NUL in a search box or `?q=` filter reached PostgreSQL and came back as a
  500; such input is now refused with a 422. Names also refuse text-direction characters, which could
  make an audit-log entry display as something else.

- Ask and search links go to the commit a file was indexed at, not the default branch, so they show the
  lines that were quoted even after the branch moves on. Applies after migration 0013; older citations and
  files indexed before it still link to the default branch until the next re-index.
- With fallback providers configured, AI usage was sometimes recorded against the wrong provider: the shared
  fallback object stored whichever provider answered last. Each answer now carries the provider that gave it.
- The Groq and OpenRouter endpoints were hardcoded; they are now `GROQ_BASE_URL` and `OPENROUTER_BASE_URL`
  (same defaults). With Groq or OpenRouter as the main provider it is no longer also added as its own fallback.
- The PostgreSQL test suite no longer drops row-level security silently when its test role is still in use in
  another test database, and the route-leak isolation test skips instead of failing when RLS is off.
- Pull request reviews no longer send credentials on removed or unchanged diff lines to the AI. Only added
  lines were checked, so a pull request that deletes a leaked key showed that key to the model.
- The credential detector (indexing, reviews, CI logs) now also catches unquoted assignments
  (`AWS_SECRET_ACCESS_KEY=...`, `DB_PASSWORD: ...`, `?api_key=...`), passwords in connection URLs, bearer
  tokens, JWTs, and npm, GitLab and Hugging Face tokens.
- Cancelling an index, review or CI analysis is saved in the same transaction as its audit entry. Before, the
  cancel was committed first, so a failure writing the entry left a cancel with no record.
- Reading JavaScript and TypeScript imports is about 25 times faster on hostile files (a 280 kB file of
  `export` keywords: 2.5 s to 0.1 s), with identical results on 784 real files.
- `mypy` passes on Windows: the plugin runner's POSIX-only calls are behind `sys.platform` checks.

### Added

- Ask uses the dependency graph for questions about impact and dependencies: import statements become numbered,
  checked sources (a citation has `kind: "import"` and points at the real line), and a computed summary says how
  far a change reaches. Turn off with `ASK_USE_DEPENDENCY_GRAPH=false`.
- A Dependencies tab on the repository page: key figures, the most depended-on files, outside packages, circular
  imports, and a per-file view of what it imports, who imports it and what a change to it could reach, with line
  links to the indexed commit on GitHub.
- Dependency graph: indexing now records which files import which (Python, JavaScript, TypeScript), and two
  read-only API routes return a repository summary (most depended-on files, outside packages, files that
  import each other in a circle) and a per-file view with impact analysis, every file that could be affected
  if it changes. Existing indexes fill in on their next run without any embedding. Migration 0012.

### Added

- Plugin host library: a client that talks to a plugin process and kills it on a missed deadline, an
  oversized or flooding output, a bad reply or an imposter; a locked-down Docker command (no network, read-only,
  no capabilities, non-root, limits, no environment) and a development runner; `python -m app.plugins run`.
  Not connected to the API or worker yet; the Docker command is tested as a command, not run against Docker.
- Plugin foundations: a strict manifest format (`plugin.json`) with a closed permission list and no way to
  name a command line, a validator (`python -m app.plugins validate <folder>`), a one-file Python helper, a
  working `word-count` example and the specification in `docs/PLUGINS.md`. DevPilot does not run plugins
  yet; that needs the isolated execution service.

### Added

- New Docker installs run the API as an unprivileged database role by default: the database container
  creates `devpilot_app` on first start (`infra/db/init/01-app-role.sql`) and `.env.example` sets
  `DATABASE_ROLE`, so row-level security is enforced out of the box. An existing database adds the role
  with one command (`docs/SELF_HOSTING.md` step 6). A missing role now fails with a message that says
  what to do.
- Tenant isolation enforced by PostgreSQL itself (row-level security, migration 0011): 21
  organization-owned tables, so a route that forgets its organization filter cannot leak another
  organization's data. It applies when the API connects as an unprivileged role: set `DATABASE_ROLE`
  (setup in `docs/SELF_HOSTING.md`). `/health` now reports `row_level_security`.
- Web: **Cancel** buttons for queued or running indexes, reviews and CI analyses (members and above), and a
  "cancelled" status everywhere a job status is shown. A status the web does not know yet is now shown by
  name instead of breaking the page.
- Cancel queued or running background jobs: `POST .../repos/{repo}/index/cancel`,
  `.../pull-requests/{pr}/review/cancel` and `.../ci-runs/{run}/analysis/cancel`. Member role, audited,
  idempotent (cancelling twice is fine, cancelling a finished job answers 409). A cancelled job is
  marked `cancelled`, a late worker does nothing, and a running job stops at its next check and
  saves nothing more. New migration 0010 adds the `cancelled` status.

### Fixed

- Migration 0011 no longer reads the live table list, so adding a table can no longer break it on a fresh
  database; `rls_statements()` takes `only=` and a test enforces it.

### Changed

- Web: one shared set of form controls and loading, error and empty states (`components/ui/input.tsx`,
  `components/ui/states.tsx`). Fields have a visible 3:1 border, native selects have a drawn arrow, and
  invalid fields turn red. The top bar no longer uses a blur, nav group names are sentence case, the phone
  breadcrumb keeps the page title, and the phone menu manages keyboard focus.

### Added

- Audit log: member, team, GitHub-connection and AI-work actions are recorded and shown to admins and
  owners on the Team page (`GET /api/v1/orgs/{org_id}/audit-log`, `docs/AUDIT.md`).
- Optional per-workspace daily cap on AI requests (`AI_ORG_DAILY_REQUEST_LIMIT`, off by default).
- API security headers, `X-Request-ID` on every response, an access log without query strings, and a
  JSON 500 that names only the request id.
- `/api/v1/health/live` and `/api/v1/health/ready` (the existing `/health` keeps working).
- Web security headers; the Content-Security-Policy is report-only for now.
- Security and operations guides (`docs/SECURITY.md`, `docs/OPERATIONS.md`).
- Open-source project files: Apache-2.0 license, contributing guide, code of conduct, security
  policy, support guide, roadmap, issue and pull request templates, Dependabot for npm and GitHub Actions.
- Self-hosting guide (`docs/SELF_HOSTING.md`).
- Foundation: FastAPI API, Next.js web app, PostgreSQL with pgvector, Redis, Celery worker, Docker Compose
  for the database and Redis, CI workflow running lint, types, tests and build.
- Sign-in with Supabase Auth; organizations, teams and roles (owner, admin, member, viewer).
- Read-only GitHub App integration: repositories, commits, issues, pull requests, workflow runs,
  webhooks with signature checks and duplicate-delivery handling.
- AI provider layer: Gemini and Anthropic, plus optional Groq and OpenRouter fallbacks; retries,
  daily-quota detection, usage records.
- Repository indexing with secret exclusion, chunking, embeddings and pgvector search.
- Ask questions about your code, with citations checked against the retrieved code; saved private
  conversations.
- AI pull request reviews with findings checked against the real diff.
- AI analysis of failed GitHub Actions runs, with credentials redacted and quoted log lines verified.
- AI usage dashboard and analytics page.
- Web app shell with dark and light themes and pages for Dashboard, Repositories, Assistant, Code
  Search, Code Reviews, CI/CD, Analytics, Integrations, Team and Settings.

### Changed

- New look: warm paper-white by default (the dark theme is warm charcoal), an ink sidebar with grouped
  navigation, one cobalt accent, Instrument Serif page titles, IBM Plex Sans and Mono, calmer charts and
  flat status tags. Purple and cyan are gone. New sign-in page and landing page with an illustration drawn
  in code. Design guide: `docs/DESIGN.md`.
- The theme default is now light; a saved choice of dark is kept.
- Review findings show *location verified* when their file and lines were checked against the diff.
- AI usage limits (Ask, reviews, CI analyses) are now taken atomically before the AI call. Previously
  Ask counted finished answers, so a burst of parallel questions all got through.
- A review or CI analysis request now counts against the limit even when it is answered from an
  earlier result.
- CORS now allows only the methods and request headers the web app uses.
- With `ENVIRONMENT=production` the API docs are switched off and HSTS is sent.
- Database connections give up after 5 seconds (`DB_CONNECT_TIMEOUT_SECONDS`).
- Failed health checks log one warning line instead of a traceback each time.

### Fixed

- CI analysis now says when a job never started instead of reporting an expired log.
- Sidebar keeps its page links visible on short windows.
- Port numbers in the README and `.env.example` now match `docker-compose.yml`.
