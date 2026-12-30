# Implementation status

Checked against the project brief ("Master Development Instruction"). A box is ticked only when
the feature works and has automated tests. Last updated for **background jobs under row-level security** (2026-12-10). The phase headings below
were last reviewed for Phase 10, milestone F, the open-source readiness step and security foundations
milestones A and B (2026-11-26).

Numbering note: the brief has its own eight phases. This repo's early commits used a different
numbering (Phases 1 to 7). To avoid confusion this file uses the brief's names, and the
development log maps one to the other.

## Test results (last full run)

| Suite | Result |
|---|---|
| API on SQLite | 1661 passed, 72 skipped; run 2026-12-12 after automatic reviews. Before that: 1621 passed, 70 skipped (the skipped ones need PostgreSQL or `TEST_REDIS_URL`); run 2026-12-11 after the Render deployment files. Before that: 1593 passed, 67 skipped after email invitations. Before that: 1547 passed, 66 skipped after plans and billing. Before that: 1495 passed, 66 skipped after the AI cost controls. Before that: 1466 passed, 62 skipped after the read-through hardening |
| API on PostgreSQL 16 + pgvector | 1659 passed, 32 skipped (full run 2026-12-11 after the Render deployment files, with `TEST_REDIS_URL` set, PostgreSQL 16 in Docker on Windows). Before that: 1628 passed, 32 skipped after email invitations. Before that: 1581 passed, 32 skipped after plans and billing. Before that: 1529 passed, 32 skipped (full run 2026-12-10 after the AI cost controls, with `TEST_REDIS_URL` set, PostgreSQL 16 in Docker on Windows). Before that: 1496 passed, 32 skipped (full run 2026-12-10 after the read-through hardening, PostgreSQL 16 in Docker on Windows). Before that: 1465 passed, 32 skipped (full run 2026-12-10 with background jobs under row-level security, the whole suite as an unprivileged role, PostgreSQL 16 in Docker on Windows). Before that: 1123 passed, 32 skipped (full run 2026-12-09 with exact-commit citation links, PostgreSQL 16 in Docker on Windows; the skips are Linux-only process limits, symlinks and two no-pgvector checks; `alembic check` clean). Before that: 1096 passed, 2 skipped (2026-12-08, Ask-impact branch, PostgreSQL 16 with pgvector 0.6.0 in a sandbox), the whole suite as an unprivileged role so row-level security is enforced; includes the concurrent-limit, cancel-versus-save lock and cross-organization isolation tests; `alembic upgrade head` on a fresh database, `alembic check`, the 0012 to 0011 round trip and a full downgrade to base and up pass |
| Web (Vitest) | 419 passed in 51 files (run 2026-12-12 after automatic reviews). Before that: 405 passed in 50 files (run 2026-12-11 after email invitations); `npm run lint`, typecheck and `npm run build` pass with TypeScript 5.9.3 (back from 7.0.2, which typescript-eslint and eslint-config-next do not support). Before that: 386 passed in 48 files after plans and billing. Before that: 317 passed in 39 files (2026-12-08) |
| Lint, types, build | ruff, mypy, ESLint 9, `tsc` and the production build (Next 16) clean (re-run 2026-12-03); `npm audit --omit=dev` 0 |
| End-to-end (Playwright) | **not set up** |
| Load tests | run 2026-12-14 on one Windows computer, not on a server: 30 people at once, 95% of pages within 0.17 s, no failures; 100 people, slow (5.4 s) but no failures ([`CHECKS.md`](CHECKS.md)) |
| Attack (OWASP ZAP) | run 2026-12-14 against the API as a signed-in owner: no medium or high risks, no 500s. An automatic scan, not a person |

The new web shell has been opened in a browser (2026-11-22) but **not on a phone-sized screen**, and there
are no end-to-end tests. Check the layout by eye before relying on it.

## Brief phase 1: foundation and UI: partly done

- [x] Monorepo (`apps/api`, `apps/web`; the brief suggests `backend/` and `frontend/`, we keep ours)
- [x] FastAPI, PostgreSQL, SQLAlchemy 2, Alembic (12 migrations, `alembic check` in CI)
- [x] Supabase authentication, organizations, roles (owner, admin, member, viewer), teams
- [x] Docker Compose for the database and Redis
- [x] Design system (`docs/DESIGN.md`): warm paper light theme by default, warm charcoal dark theme, ink sidebar, cobalt accent (status colors only for status), Instrument Serif titles with IBM Plex Sans and Mono; tokens, shared components, sign-in and landing pages with illustration are in code; most pages checked in a headless browser with sample data, CI analysis, code search, settings and integrations not yet
- [x] App shell: sidebar (collapsible), mobile drawer, top bar with breadcrumbs, theme toggle,
      workspace switcher, usage meter, sign out
- [x] Dashboard with real data (counts, activity chart, AI usage chart, recent lists)
- [x] Routed pages: Dashboard, Repositories, Assistant, Code Search, Code Reviews, CI/CD,
      Analytics, Integrations, Team, Settings
- [ ] Brief pages with no feature behind them yet, so no page: test generator, documentation, code
      health (issue planning lives in each repository's Issues tab)
- [x] The old all-in-one **Workspace** page is retired: its sections live on the pages above, and
      `/orgs/{id}` now redirects to the dashboard
- [ ] Settings sections from the brief that don't exist yet: notifications, security, API keys,
      subscription (no placeholders are shown for them)
- [ ] shadcn/ui components beyond Button and Card, Monaco, React Hook Form, Zod, React Flow
- [ ] Playwright end-to-end tests
- [x] Team page: members, roles (with the same rules the server enforces), teams, leave workspace
- [x] Invitations by email (`docs/INVITATIONS.md`): everyone joins by invitation and accepts signed
      in with the invited address; links expire, can be resent or withdrawn, and work without email
      set up (copy the link). Email goes out over SMTP (Resend in the guide); not yet sent through a
      real mail server in testing
- [x] PostgreSQL row-level security: 26 organization-owned tables (migration 0011; `code_imports` in 0012,
      `ai_tasks` in 0014, `subscriptions` in 0015, `invitations` in 0016, `mapped_files` in 0019), enforced when the API
      connects as an unprivileged role (`DATABASE_ROLE`); `/health` reports whether it is enforced
- [x] Docker creates the unprivileged `devpilot_app` role on first start and `.env.example` sets
      `DATABASE_ROLE` (an existing database needs the one-line command in `SELF_HOSTING.md` step 6)
- [x] Background jobs under row-level security: indexing, reviews, CI analyses and GitHub syncs act for
      their organization once they have claimed their work (`app/services/job_scope.py`), tested on
      PostgreSQL as an unprivileged role (2026-12-10). Three places stay in system mode by design, protected by
      the code's own scoping: each job's claim step (it has to read its own row to learn whose work it is),
      GitHub webhooks (an event names an installation, not an organization) and AI usage records (their own
      session, with an explicit organization)
- [x] Docker images for the API and web app (non-root, hash-checked runtime dependencies, base images pinned by
      digest) and `docker compose --profile app up` for the whole stack with a migration step; built and run on
      Windows with Docker Desktop on 2026-12-09, and built in CI. HTTPS comes with the one-server
      setup or Render. Not yet: several API containers behind a load balancer, a worker health check
- [x] AI provider fallback (Copilot-written, merged on main): Groq/OpenRouter through an OpenAI-compatible
      provider, used when the main provider's quota is spent

## Brief phase 2: GitHub integration: mostly done (read-only)

- [x] GitHub App install flow, installation tokens, repository list, sync jobs
- [x] Commits, issues, pull requests, workflow runs, pull request diffs
- [x] Webhooks with signature check, idempotent delivery handling
- [x] Disconnect and suspended-installation handling
- [x] Repository pages: searchable, filterable, paged list; detail with overview, commits,
      pull requests and issues
- [x] File browser and code viewer on the default branch, read live from GitHub, credential files and lines hidden
      (`docs/FILES.md`)
- [ ] Other branches and syntax highlighting in the viewer
- [ ] Rate-limit backoff is handled for retries; no dedicated dashboard for it

## Brief phase 3: AI codebase assistant: partly done

- [x] Provider interface, Gemini and Anthropic providers, retries, timeouts, usage records
- [x] Daily-quota detection (fail fast with a clear message)
- [x] Indexing with secret exclusion, chunking, embeddings, pgvector search
- [x] Ask with answers that cite real files, citations checked against retrieved code
- [x] Assistant page: saved private conversations, a repository choice per conversation, example
      questions, sources with line links, copy answer, generate the latest answer again
- [x] Workspace AI keys: an admin adds keys for Gemini, Anthropic, Groq and OpenRouter, encrypted at rest and tried
      before saving; a workspace with its own never uses the server's; migration 0020 (`docs/AI.md`, 2026-12-13)
- [x] Dependency map without AI: built first and saved whole, so the graph, Impact and the merge brief work with
      no key, no quota and no AI requests left; migration 0019 (`docs/INDEXING.md`, 2026-12-13)
- [x] Dependency graph (Python, JavaScript, TypeScript): imports are stored while indexing; API routes give a
      repository summary (most depended-on files, outside packages, import cycles) and a per-file view with
      impact analysis (`docs/INDEXING.md`)
- [x] Web: a Dependencies tab on the repository page (key figures, most depended-on files, outside packages, circular
      imports, and a per-file view with imports, importers and impact, each line linked to the indexed commit on GitHub)
- [x] Ask uses the graph for questions about impact and dependencies: import statements become numbered, checked
      sources (`kind: "import"`) and a computed summary says how far a change reaches (`docs/ASK.md`)
- [ ] Showing `kind: "import"` citations differently in the Assistant UI; other languages, tsconfig path aliases;
      not yet seen in a real browser; not yet tried against the real Gemini model
- [ ] Streaming and a Stop button. Answers are checked against the code only after the full text
      exists, so they are returned whole, not token by token
- [x] Follow-up questions in conversations: the last few turns go along as untrusted context, never as sources
      (`ASK_FOLLOW_UP_TURNS`); not yet tried against the real Gemini model
- [ ] Tree-sitter parsing (chunking is line-based)

## Brief phase 4: AI code review: mostly done

- [x] Pull request review with findings: file, lines, severity, confidence, explanation
- [x] Findings checked against the real diff (invented paths and lines are dropped)
- [x] Credential scanner on the diff
- [x] Review pages: pull request list with filters, and a review detail page with findings
- [x] Changed-files list and diff viewer on the review page, read live from GitHub, credential lines hidden,
      findings marked on their lines
- [x] Automatic reviews per repository, off until an admin turns them on: new, reopened, ready and updated
      pull requests, through the GitHub webhook (`docs/REVIEWS.md`, migration 0017). Not yet tried with a
      real GitHub webhook
- [x] Merge brief on the pull request page: what to look at first and why, by fixed rules over the review's
      findings and the impact; seen in Edge with made-up data, not yet with a real pull request
- [x] Impact on the pull request page: which files depend on the changed ones and which no test reaches,
      from stored imports (Python, JavaScript, TypeScript); seen in Edge with made-up data, not yet with a real
      pull request
- [ ] Ruff and Semgrep findings feeding the review
- [x] Posting the merge brief to GitHub as one comment, off until an admin allows it, confirmed by a person each
      time (`docs/REVIEWS.md`, migration 0018). First posted on the real GitHub on 2026-12-13
- [x] A measured score on 30 example changes written by us: 20 with a known bug, 10 without
      (`docs/REVIEW_SCORE.md`)
- [ ] The same score on real bugs from open-source projects
- [ ] Publishing review findings as comments on their lines

## Brief phase 5: AI test generation: started (drafts only)

- [x] Draft tests for one source file from the file viewer, citing its lines; never run, never
  stored, nothing written to GitHub (`docs/TEST_GENERATION.md`)
- [x] Server-side checks on every draft: citations, names it claims to test, the suggested
  location, Python syntax (parsed, not run), risky calls, credential-looking lines
- [ ] Running tests in a sandbox (needs a written threat model first)
- [ ] Coverage, drafts for a folder or a pull request, syntax checks beyond Python
- [ ] Opening a pull request with the tests (a write to GitHub: a separate decision)

## Brief phase 6: developer automation: partly done

- [x] CI failure analysis (logs redacted, evidence quotes verified)
- [x] CI/CD pages: run history with filters, run detail with the AI analysis
- [x] Issue planning: read-only plans for a GitHub issue from the repository Issues tab, citing the indexed
      code, nothing posted or stored (`docs/PLANNING.md`)
- [x] Documentation drafts for one source file from the file viewer: an overview and doc comments,
      citing its lines; definitions located by the server; every comment checked to be only a
      comment; nothing posted or stored (`docs/DOC_GENERATION.md`)
- [x] Task history: every issue plan, test draft and docs draft that ran (what, on what, who, when, how
      it went), on its own page with filters; never the plan or draft (`docs/TASK_HISTORY.md`)
- [ ] Documentation for a folder, a README draft

## Brief phase 7: analytics and SaaS: partly done

- [x] AI usage dashboard (calls, tokens, errors, quota status) and usage records
- [x] Analytics page: AI work and CI outcomes per day, CI success rate, average review and analysis
      times, findings by severity, tokens per day (activity counts, not productivity claims)
- [x] Subscriptions, entitlements and billing through Paddle: Free, Starter and Team plans with
      member, repository, daily request and daily token limits (`docs/BILLING.md`). Off by default;
      the Paddle checkout's CSP has not been checked in a browser yet
- [x] Audit log: member, team, GitHub-connection and AI-work actions, shown to admins
- [ ] Team analytics

## Brief phase 8: production hardening: started

- [x] CI workflow runs lint, types, tests and build for both apps
- [x] Liveness and readiness endpoints (`/health/live`, `/health/ready`)
- [x] Dockerfiles for the API (also the worker and migrations) and the web app, built in CI
- [x] Free Render Blueprint (`render.free.yaml`, `docs/DEPLOY_RENDER_FREE.md`): web app and API on Render's free
      plan, PostgreSQL at Neon, jobs inside the API, the database prepared at each API start (`python -m app.serve`).
      Checked locally under the free plan's limits; **not yet deployed to Render or Neon**
- [x] Render Blueprint (`render.yaml`, `docs/DEPLOY_RENDER.md`): HTTPS from Render, private PostgreSQL
      and Key Value, Render's database backups, the database role and migrations before each API deploy
      (`python -m app.db.prepare`), tested against the API's settings. **Not yet deployed to Render**:
      the steps were checked locally (the prepare step in the API image on PostgreSQL 16, the Blueprint
      against Render's published schema), not on Render itself
- [x] One-server setup (`infra/server`, `docs/DEPLOY_SERVER.md`): HTTPS through Caddy, encrypted nightly backups sent
      off the server, restore, updates. Run end to end on a throwaway Ubuntu system, **not yet on a real server**
- [x] Error tracking with Sentry, off by default ([`ERROR_TRACKING.md`](ERROR_TRACKING.md))
- [ ] OpenTelemetry (uptime and missed-backup alerts: outside services, set up by hand from the guide)
- [x] A tried restore from backup (the one-server setup)
- [x] Load test and automatic attack scan ([`CHECKS.md`](CHECKS.md))
- [ ] Security review by a person
- [ ] Final production-readiness assessment

## Security and operations foundations (brief sections 6 and 15): started

Milestones A and B, with tests:

- [x] API: security headers, request ids, access log without query strings, JSON 500 without details,
      CORS limited to the methods and headers the web app uses, API docs off in production, HSTS in production
- [x] Web: nosniff, referrer and permissions policies; framing protection and HSTS in production
- [x] Database connection timeout, and a statement timeout (60 s) on the API's and workers' connections
- [x] Web Content-Security-Policy enforced in production, after checking a production build page by page
      in a browser (it stays report-only in development); `Cross-Origin-Opener-Policy`, no `X-Powered-By`
- [ ] Checked on a deployed site behind HTTPS (HSTS and the production headers were checked on localhost)
- [x] Request body limit (1 MB; 25 MB for the GitHub webhook), a rate limit on every signed-in request,
      AI usage slots for code search and the connection test, and a refusal to start in production with
      unsafe settings (`Settings.unsafe_settings()`)
- [x] A test that every route is signed-in, membership-checked and role-checked as it should be, and a
      test that no tracked file holds a credential
- [x] A private key is withheld whole wherever text goes to the model (review diffs, CI logs, indexed
      chunks, the file viewer and drafts), even when the text starts inside it; CI log lines are checked
      before they are shortened; pull request titles and descriptions and issue titles are checked too
      (2026-12-10, `secret_lines` in `app/services/indexing/secretscan.py`)
- [x] Atomic AI usage limits for Ask, reviews and CI analyses (per person per minute), tested with real
      concurrent connections on PostgreSQL; optional daily cap per workspace
- [x] Audit log (member, team, GitHub, indexing, review, CI and AI-connection actions) with an
      admin-only API and a card on the Team page
- [x] Cancelling queued and running jobs (milestone C): indexing, reviews and CI analyses, with the
      `cancelled` status, three audited API routes and tests for the races (migration 0010)
- [x] Cancel buttons and the `cancelled` status in the web app (repository overview, code reviews, CI/CD; members and above)
- [ ] Audit log retention and export; audit entries for the rest of the write routes as they appear
- [x] Starting an index takes AI usage slots, per person per minute (`INDEX_RATE_LIMIT_PER_MINUTE`)
      and from the workspace's daily cap (2026-12-10)
- [x] Hardening from the code read-through (2026-12-10): a sync no longer removes repositories past
      the first 1,000; a sync job delivered twice runs once; database errors don't carry the values
      sent; a non-ASCII webhook signature is a 401, not a 500; a failed dependency-graph read no longer
      breaks Ask on PostgreSQL; index, review and CI audit rows commit with the reservation; CORS
      preflights carry a request id
- [x] A daily AI token budget per workspace, indexing included (`AI_ORG_DAILY_TOKEN_LIMIT`), and a
      cap on simultaneous AI provider calls across all processes (`AI_MAX_CONCURRENT_CALLS`, Redis);
      both off by default (2026-12-10)
- [ ] Per-address rate limits (belong in the reverse proxy; see docs/SECURITY.md)
- [x] Dependency scanning in CI (pip-audit, npm audit) and Dependabot for npm, Python, Actions and Docker
- [ ] Metrics, tracing, queue-depth and worker health

## Open source and community: partly done

- [x] Apache-2.0 `LICENSE` and `NOTICE`
- [x] `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `SUPPORT.md`, `CHANGELOG.md`, `ROADMAP.md`
- [x] Issue forms, pull request template, Dependabot for npm and GitHub Actions
- [x] `docs/SELF_HOSTING.md` (development setup only; the steps were not run end to end on a clean machine)
- [ ] Switch on **private vulnerability reporting** and **Discussions** in the GitHub repository
      settings (`SECURITY.md` and the issue chooser link to them; this cannot be done from the code)
- [ ] Docs the brief names that don't exist yet: `DATABASE.md`, a threat model in `docs/SECURITY.md`,
      `SCALABILITY.md`, `AI_SYSTEM.md` (`OPERATIONS.md` exists)
- [ ] Dependabot for the Python dependencies: it announces new versions in `uv.lock`, but they are installed from
      `requirements.lock`, which it doesn't read, so they are applied by hand (`docs/VERSIONS.md`)
- [x] Plugin manifest v1 (strict, closed permission list, no command line), validator
      (`python -m app.plugins validate`), Python helper, `word-count` example and spec (`docs/PLUGINS.md`)
- [x] Plugin host library (`app/plugins/host`): protocol client with deadlines and size caps that kills a
      misbehaving plugin, a locked-down Docker command (tested as a command only), a development runner, and
      `python -m app.plugins run`
- [ ] Running plugins from the app: wiring to the API and a worker, install and settings, the egress proxy,
      signing, a Node.js helper, more examples, the plugin directory page, a real-Docker test in CI
- [ ] Good-first-issue labels, public discussions

## Known issues

- **Dependency vulnerabilities: resolved.** `npm audit` reported 13 production findings (25 in all)
  on Next 15 and the Tailwind 3 toolchain. After moving to Next 16.4.6 and Tailwind 4.3 it reports
  0. Re-run it regularly: `cd apps/web; npm audit`.
- **Dashboard weight.** `/dashboard` loads about 331 kB of JavaScript because of the chart library.
- **Free-tier AI quota.** A free Gemini key allows about 20 requests a day per model; see `docs/USAGE.md`.
- **Nav.** The sidebar lists only pages that work. Features are added to `lib/nav.ts` when they exist.
