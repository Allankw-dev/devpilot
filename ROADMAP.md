# Roadmap

This is the plan, not a promise. Order can change. What exists today, with test results, is in
[`docs/IMPLEMENTATION_STATUS.md`](docs/IMPLEMENTATION_STATUS.md).

## Where it stands

Working today: repository indexing and code search, asking questions about code with checked
citations, AI pull request reviews, AI analysis of failed CI runs, usage and analytics pages, teams
and roles. GitHub access is read-only, except for merge briefs a person posts.

## Now: project foundations

- Open-source files and a self-hosting guide (done in this release).
- Security basics, part 1 (done): HTTP security headers, request IDs, separate liveness and readiness
  endpoints.
- Security basics, part 2 (done): an audit log that admins can read, and AI usage limits that
  concurrent requests can't get past, with an optional daily cap per workspace.
- Security basics, part 3 (done): cancelling jobs from the API and the web app, and the web
  Content-Security-Policy enforced in production after a check in a browser.
- Row-level security is in and on by default for new Docker installs, and background jobs (indexing,
  reviews, CI analyses, GitHub syncs) act for their workspace once they have claimed their work. GitHub
  webhooks still look across workspaces, by design.
- Dockerfiles for the API and web app (done: `docker compose --profile app up` runs the whole stack); next: a
  documented internet-facing deployment with HTTPS and backups.

## Next: more of the product

- Issue planning (done: read-only plans for GitHub issues, citing the code; `docs/PLANNING.md`) and task
  history (done: what ran, never the plans or drafts; `docs/TASK_HISTORY.md`).
- Test generation (started: drafts for one file, never run; `docs/TEST_GENERATION.md`); next: more
  languages checked, and drafts for a pull request's changes.
- Documentation generation (started: drafts for one file, never stored; `docs/DOC_GENERATION.md`); next: a
  folder or README draft.
- Follow-up questions in conversations (done: the last few turns go along as context only); next: streaming
  answers with a Stop button.
- Diff viewer on review pages (done); file browser and code viewer (done); next: other branches and syntax highlighting.
- Review score (done: 30 examples of our own; `docs/REVIEW_SCORE.md`); next: real bugs from open-source projects.

## Later: needs design first

- A sandbox for running generated tests. It needs a written threat model before any code.
- Coordinated agents with explicit per-agent permissions, cost ceilings and human approval for every
  write to a repository.
- Automations (started: automatic pull request reviews, switched on per repository; `docs/REVIEWS.md`);
  next: more triggers, conditions, approval steps and run history.
- Plugins: the manifest, permissions, validator, Python helper and the host library (client, Docker and dev
  runners) are in (`docs/PLUGINS.md`); next: wiring them to the API and a worker, install and settings, the
  egress proxy, signing, a Node.js helper.
- Billing and plan limits, GitLab and Bitbucket adapters.
- Observability (metrics, tracing), load tests with published results, backup and restore tests.

## Not planned

- Merging pull requests or pushing code automatically.
- Sending private code to an AI provider you did not configure.
