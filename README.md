# DevPilot AI

**Know what to check before you merge.** DevPilot AI is an open-source code review tool for GitHub. It shows which files in a pull request
to read first, what the change can break, and where the possible bugs are. It also explains failed CI runs and answers questions about your
code with checked citations.

- **What to read first:** fixed rules, not an AI, order the files: serious findings, many files depending on them, no test reaching them.
- **Measured, mistakes included:** on 30 small examples of our own, the AI review caught 20 of 20 known bugs, and 2 of 10 changes without a
  bug got a finding anyway. It was 5 of 10 before we improved the review with these same examples ([every result](docs/REVIEW_SCORE.md)).
- **Read-only by default:** the only thing it can post is a merge brief, after a person confirms the exact text.

**See a finished review without signing in:** <https://devpilot-online.vercel.app/example>.

**Status: early development.** GitHub access is read-only, except for a merge brief a person chooses to post. To run it on the internet, see [`docs/DEPLOY_SERVER.md`](docs/DEPLOY_SERVER.md) (one server, free on Oracle Cloud), [`docs/DEPLOY_RENDER.md`](docs/DEPLOY_RENDER.md) (Render, paid) or [`docs/DEPLOY_RENDER_FREE.md`](docs/DEPLOY_RENDER_FREE.md) (Render, Neon and Vercel, free, with limits). The free one has been running at
<https://devpilot-online.vercel.app> since January 2027; the other two have not been checked on the real service yet.
See [`ROADMAP.md`](ROADMAP.md) for what is planned and [`docs/IMPLEMENTATION_STATUS.md`](docs/IMPLEMENTATION_STATUS.md)
for what works today. Project rules are in `CLAUDE.md`; versions are in `docs/VERSIONS.md`.

**Were you given the address of a DevPilot server?** Start with [`docs/GETTING_STARTED.md`](docs/GETTING_STARTED.md).
The rest of this page is for running your own.

## Local setup

Prerequisites: Docker, Python 3.12+, Node 22+. The full walkthrough (Supabase, GitHub App, AI key,
what data leaves your machine) is in [`docs/SELF_HOSTING.md`](docs/SELF_HOSTING.md).

```powershell
copy .env.example .env
docker compose up -d

# API setup
cd apps\api
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.lock
pip install -e . --no-deps
alembic upgrade head

# Web setup (new terminal)
cd apps\web
copy ..\..\.env.example .env.local   # keep only the NEXT_PUBLIC_* lines
npm install
```

### Start the app

After setup, run the API and web app in separate terminals from the repository root:

```powershell
# Terminal 1 - API
cd apps\api
.venv\Scripts\Activate.ps1
uvicorn app.main:app --reload --port 8001
```

```powershell
# Terminal 2 - Web
cd apps\web
npm run dev
```

Open http://localhost:3009. The page shows API, database and Redis status.

Prefer containers? `docker compose --profile app up -d --build --wait` builds and runs the API, a worker
and the web app as well; see "Running it all in Docker" in [`docs/SELF_HOSTING.md`](docs/SELF_HOSTING.md).
Health endpoints: http://localhost:8001/api/v1/health (detail), `/api/v1/health/live` (process is up) and
`/api/v1/health/ready` (database and Redis answer); see [`docs/OPERATIONS.md`](docs/OPERATIONS.md)

## Auth

Sign-in uses Supabase Auth; organizations, teams and roles live in our own Postgres.
Setup steps are in [`docs/AUTH.md`](docs/AUTH.md). After pulling new migrations run
`alembic upgrade head` in `apps\api`.

## GitHub

Repositories, pull requests, issues, commits and CI runs come from a GitHub App that only needs to read.
Setup, including the webhook tunnel for local testing, is in [`docs/GITHUB.md`](docs/GITHUB.md).
From a repository's **Issues** tab you can ask for a read-only plan for an issue that cites the code
([`docs/PLANNING.md`](docs/PLANNING.md)); nothing is posted to GitHub. The **Files** tab browses the default
branch and opens files as text, with credential files and lines hidden ([`docs/FILES.md`](docs/FILES.md)).
On a source file, **Draft tests** proposes a test file for you to read and run yourself; DevPilot never
runs or stores it ([`docs/TEST_GENERATION.md`](docs/TEST_GENERATION.md)). **Draft docs** proposes an overview and
doc comments in the file's own style, for you to paste ([`docs/DOC_GENERATION.md`](docs/DOC_GENERATION.md)).
**Task history** lists every plan and draft that ran, who ran it and how it went, without the plans or drafts
themselves ([`docs/TASK_HISTORY.md`](docs/TASK_HISTORY.md)).

## AI

Gemini through a provider abstraction (Anthropic optional). Needs an API key and model names in
`.env`; see [`docs/AI.md`](docs/AI.md). Verify with **Test AI connection** on the Integrations page.
With `SECRETS_ENCRYPTION_KEY` set, each workspace can add its own keys there instead.

## Background jobs and code search

GitHub syncs and repository indexing run on a Celery worker (Redis is the queue):

```powershell
cd apps/api
celery -A app.jobs.celery_app worker --loglevel=info --pool=solo   # Windows
```

No worker yet? Set `JOB_BACKEND=inline` to run jobs inside the API. See
[`docs/INDEXING.md`](docs/INDEXING.md) for indexing, limits, exclusions and troubleshooting.

## Ask questions about your code

Once a repository is indexed, ask things like "where is authentication implemented?" and get an
answer with citations to exact files and lines. See [`docs/ASK.md`](docs/ASK.md).

## Pull request reviews

Click **Review** on a pull request for an AI review with findings (file, lines, severity, suggested fix).
The **merge brief** above it says which files to look at first and why. Reviews are never posted to GitHub; a
member can post the brief as one comment, if an admin allows it. See [`docs/REVIEWS.md`](docs/REVIEWS.md).

How many bugs does it find, and how often does it cry wolf? The measured result, misses included, is in
[`docs/REVIEW_SCORE.md`](docs/REVIEW_SCORE.md).

## CI failure analysis

Click **Analyze** on a failed GitHub Actions run for an AI explanation of what broke and why, with
quotes from the logs. Credential-looking lines never reach the model. Nothing is posted to GitHub or
re-run. See [`docs/CI.md`](docs/CI.md).

## Status and architecture

What works, what doesn't and the latest test results: [`docs/IMPLEMENTATION_STATUS.md`](docs/IMPLEMENTATION_STATUS.md).
How the code is organized: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). What changed and when:
[`docs/DEVELOPMENT_LOG.md`](docs/DEVELOPMENT_LOG.md).

Web tests: `cd apps/web; npm test`.

## AI usage

See where AI requests, tokens and errors go, per feature and model, and how close you are to your
provider's daily limit. See [`docs/USAGE.md`](docs/USAGE.md).

## Inviting your team

Admins invite people by email from the Team page; they join by accepting, signed in with that
address. Email is optional (admins can copy the link). See [`docs/INVITATIONS.md`](docs/INVITATIONS.md).

## Plans and billing

Off by default. With `BILLING_PROVIDER=paddle`, workspaces are on Free, Starter or Team, each with
member, repository and daily AI limits, and admins upgrade in Settings through Paddle's checkout.
See [`docs/BILLING.md`](docs/BILLING.md).

## Ports

DevPilot uses non-default host ports so it doesn't clash with other dev tools
(WSL port forwarding commonly takes 3000, 5432 and 8000):

| Service | Port |
|---|---|
| Web | 3009 |
| API | 8001 |
| Postgres (Docker) | 15433 |
| Redis (Docker) | 6380 |

## Checks

```powershell
cd apps\api; pytest; ruff check .; mypy .; alembic check
cd apps\web; npm run lint; npm run typecheck; npm run build
```

## Contributing

Contributions are welcome. Read [`CONTRIBUTING.md`](CONTRIBUTING.md) first, and follow the
[Code of Conduct](CODE_OF_CONDUCT.md). Need help? See [`SUPPORT.md`](SUPPORT.md).

## Security

Report vulnerabilities privately, not as public issues: see [`SECURITY.md`](SECURITY.md).

## License

Apache License 2.0. See [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE).
