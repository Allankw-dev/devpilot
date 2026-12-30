# Self-hosting

You can run DevPilot on your own machine without paying DevPilot anything. You do need three outside
accounts, all with free tiers: a **Supabase** project (sign-in), a **GitHub App** (repository
access) and an **AI provider key** (Gemini by default).

> **Status: runs on one machine; not an internet-facing deployment.** Steps 1 to 6 run the app with
> `uvicorn` and `npm run dev`. [Running it all in Docker](#running-it-all-in-docker) runs the same app
> from images instead. Neither sets up HTTPS, backups or monitoring, so don't expose an instance to the
> internet until you have read [`SECURITY.md`](../SECURITY.md) and the known issues in
> [`IMPLEMENTATION_STATUS.md`](IMPLEMENTATION_STATUS.md). To put it on the internet with HTTPS and
> backups, use one Linux server ([`DEPLOY_SERVER.md`](DEPLOY_SERVER.md), free on Oracle Cloud) or Render
> ([`DEPLOY_RENDER.md`](DEPLOY_RENDER.md)).

## What you need

| Tool | Version |
|---|---|
| Docker (with Compose) | any recent version |
| Python | 3.12 or newer |
| Node.js | 22 or newer |
| Git | any |

Commands are for Windows PowerShell. On macOS or Linux, replace `copy` with `cp` and
`.venv\Scripts\Activate.ps1` with `source .venv/bin/activate`.

## 1. Get the code and the services

```powershell
git clone https://github.com/Allankw-dev/devpilot.git
cd devpilot
copy .env.example .env
docker compose up -d
```

Docker Compose starts PostgreSQL (with pgvector) and Redis on non-default host ports so they don't
clash with other tools:

| Service | Host port |
|---|---|
| Web | 3001 |
| API | 8001 |
| PostgreSQL | 15433 |
| Redis | 6380 |

Check both are healthy: `docker compose ps` should show `healthy` for `db` and `redis`. The first start
of the database also creates an unprivileged role the API runs as (step 6).

## 2. Fill in `.env`

Edit the `.env` file in the repository root. Nothing in it has a working default for the three outside
services, and the file is ignored by Git, so never commit it.

| Setting | Where to get it | Guide |
|---|---|---|
| `SUPABASE_URL` | your Supabase project | [`AUTH.md`](AUTH.md) |
| `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GITHUB_WEBHOOK_SECRET`, `GITHUB_APP_PRIVATE_KEY_PATH` | your GitHub App | [`GITHUB.md`](GITHUB.md) |
| `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_EMBEDDING_MODEL` | Google AI Studio | [`AI.md`](AI.md) |
| `SECRETS_ENCRYPTION_KEY` (optional) | you generate it; lets each workspace add its own AI keys | [`AI.md`](AI.md), "Workspace keys" |

Model names have no default on purpose: providers rename and retire models, so pick current ones
from your provider's model list. Keep the GitHub App's `.pem` file **outside** the repository.

Then create the web app's file `apps\web\.env.local` with only the `NEXT_PUBLIC_*` lines from
`.env.example` filled in:

```powershell
copy .env.example apps\web\.env.local
```

Delete every line that doesn't start with `NEXT_PUBLIC_` from that copy: those other values are
server secrets and must not sit in a web app folder.

## 3. Start the API and the worker

```powershell
cd apps\api
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.lock
pip install -e . --no-deps
alembic upgrade head
uvicorn app.main:app --reload --port 8001
```

In a second terminal, start the background worker (it runs GitHub syncs, indexing, reviews and CI
analyses). On Windows the `solo` pool is required:

```powershell
cd apps\api
.venv\Scripts\Activate.ps1
celery -A app.jobs.celery_app worker --loglevel=info --pool=solo
```

No worker? Set `JOB_BACKEND=inline` in `.env` and restart the API. Jobs then run inside the API
process, which is simpler but loses a running job if the API restarts.

## 4. Start the web app

```powershell
cd apps\web
npm install
npm run dev
```

Open <http://localhost:3001>.

## 5. Check that it works

1. <http://localhost:8001/api/v1/health> shows the API, database and Redis as `ok`.
2. Sign up at `/login`, land on the dashboard and create an organization. You become its owner.
3. On **Integrations**, click **Connect GitHub**, choose repositories, and wait for the first sync.
4. On **Integrations**, click **Test AI connection** (admins only). It sends one tiny prompt.
5. On **Repositories**, index one, then ask a question on **Assistant**.

## 6. Database-enforced tenant isolation

DevPilot has PostgreSQL itself refuse to show one organization's rows to another (see
[`SECURITY.md`](SECURITY.md)). That only works if the API connects as an unprivileged role, because
PostgreSQL skips these rules for a superuser, which is what the Docker image's database user is.

**A new install needs nothing.** The first time `docker compose up -d` creates the database, it runs
`infra/db/init/01-app-role.sql`, which creates the role `devpilot_app`, and `.env.example` already sets
`DATABASE_ROLE=devpilot_app`. Check it: <http://localhost:8001/api/v1/health> should show
`"row_level_security": "enforced"`.

**A database that already existed** (created before this was added) did not run that script, because
Docker only runs it on an empty volume. Add the role by hand, once, after `alembic upgrade head`:

```powershell
Get-Content infra\db\init\01-app-role.sql | docker compose exec -T db psql -U devpilot -d devpilot
```

Then add `DATABASE_ROLE=devpilot_app` to your `.env` and restart the API **and the worker**. The script
is safe to run again. Migrations keep running as the login user. On a managed database, run the script
as the user that runs your migrations.

To turn it off, remove `DATABASE_ROLE` and restart; the API then behaves as it did before.

## Running it all in Docker

Instead of steps 3 and 4 you can run the API, the worker and the web app from Docker images. Do steps
1, 2 and 6 first (you still need a filled-in `.env`).

```powershell
docker compose --profile app up -d --build --wait
```

That builds two images (`apps/api/Dockerfile`, `apps/web/Dockerfile`), applies the migrations, then
starts the API, a worker and the web app. `--wait` returns once everything reports healthy. Open
<http://localhost:3009>. Plain `docker compose up -d` still starts only PostgreSQL and Redis, as before.

| Container | What it runs | Host port |
|---|---|---|
| `migrate` | `alembic upgrade head`, then exits; the API and worker wait for it to succeed | none |
| `api` | `uvicorn` | 8001 (`API_PORT`) |
| `worker` | the Celery worker, 2 jobs at a time (`WORKER_CONCURRENCY`) | none |
| `web` | the Next.js server | 3009 (`WEB_PORT`) |

Every port listens on this machine's loopback addresses only (`127.0.0.1` and `::1`), so nothing is reachable from the rest of your network. Stop the
`uvicorn` and `npm run dev` processes from steps 3 and 4 first: they use the same ports.

**Three things are different from running it by hand:**

1. **The web app's Supabase settings go in the root `.env`**, not `apps\web\.env.local`, because they
   are compiled into the web image when it is built. Copy `NEXT_PUBLIC_SUPABASE_URL` and
   `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` across, then rebuild (`--build`). Both are public values.
   The browser's API address is set for you from `API_PORT`.
2. **The GitHub App key file is mounted for you.** Compose takes `GITHUB_APP_PRIVATE_KEY_PATH` from
   `.env` (a Windows path such as `C:\Users\you\secrets\devpilot-github.pem` is fine) and mounts that
   one file read-only into the API, the worker and the migration job. The web app never gets it.
   Use a full path. There is nothing to copy; after changing the path, run `up -d` again.

   - **Check the path.** Docker Desktop creates a mistyped path on your disk as an empty folder, and
     mounts that. The API then says the key is missing (on the GitHub settings page, and in the
     `missing` list admins see). Fix the path in `.env`, delete the empty folder, and run `up -d` again.
   - **An inline key still works.** `GITHUB_APP_PRIVATE_KEY` in `.env` (the whole key on one line, with
     `\n` for line breaks) wins over the file, in Docker and when running by hand.
3. **Inside Docker the containers reach PostgreSQL and Redis by name** (`db`, `redis`); Compose sets
   `DATABASE_URL` and `REDIS_URL` for them, so leave those in `.env` as they are for running by hand.
   It also sets `CORS_ORIGINS` to the web app's address.

**The database password.** Compose uses `POSTGRES_PASSWORD` from `.env`, or `devpilot` when it isn't
set. That is fine on a laptop, where the database only listens on this machine. Anywhere else, set a
long random one (letters, digits, `-` and `_`, so it fits in a URL) **before the first start**, and put
the same value in `DATABASE_URL` for running by hand. PostgreSQL only reads it when the volume is
created; to change it on an existing database run the command below, then change `.env` and run
`docker compose --profile app up -d`:

```powershell
docker compose exec db psql -U devpilot -d devpilot -c "ALTER USER devpilot PASSWORD 'your-new-password'"
```

Everyday commands:

| To | Run |
|---|---|
| see what is running | `docker compose --profile app ps` |
| follow the logs | `docker compose --profile app logs -f api worker` |
| update after `git pull` | `docker compose --profile app up -d --build --wait` (migrations run first) |
| run more workers | `docker compose --profile app up -d --scale worker=3` |
| stop everything, keep the data | `docker compose --profile app down` |

`docker compose down -v` also deletes the database volume, with every workspace and index in it.

**What the images do for safety:** both run as an unprivileged user and cannot change their own code;
the API installs only the runtime dependencies, each checked against a hash in
`apps/api/requirements.runtime.lock`; `.env` files and keys are kept out of the build context by
`.dockerignore`; base images are pinned by digest. Only the public `NEXT_PUBLIC_*` values are build
arguments, because build arguments can be read from an image's history.

**Not covered by this Compose file** ([`DEPLOY_SERVER.md`](DEPLOY_SERVER.md) has one that adds HTTPS and backups): HTTPS (put a reverse proxy such as Caddy or nginx in front, and set
`ENVIRONMENT=production` for HSTS and to switch off the API docs; the API then refuses to start while
any setting is only fit for a laptop, and names which, see `docs/SECURITY.md`), more than one API container behind a
load balancer (the API keeps no state of its own, but the Compose file publishes one fixed port),
backups, and monitoring.

## What leaves your machine

DevPilot never sends code anywhere you didn't configure.

- **GitHub:** the app talks to GitHub's API with your GitHub App (read-only, unless you let it post merge briefs: `docs/GITHUB.md`). GitHub tokens stay on the server.
- **Your AI provider** (Gemini unless you change `LLM_PROVIDER`; for a workspace with AI keys of its own, the
  providers it added): receives pieces of your code to
  embed when you index, and the question plus retrieved code when you ask, review or analyze. Chunks
  and diff lines that look like credentials are withheld first, but this is a safety net, not a
  guarantee. If code must not leave your network, don't connect that repository.
- **Supabase:** handles sign-in (email, and GitHub identity if you enable it). It does not receive code.
- **Sentry,** only if you set `SENTRY_DSN` or `NEXT_PUBLIC_SENTRY_DSN`: receives what kind of error happened and where in
  DevPilot's code. No repository code, prompts, messages, addresses or people ([`ERROR_TRACKING.md`](ERROR_TRACKING.md)).
- Usage records store counts, token numbers, model names and error codes. Never prompts or replies.

## Updating

```powershell
git pull
cd apps\api
.venv\Scripts\Activate.ps1
pip install -r requirements.lock
alembic upgrade head
cd ..\web
npm install
```

Restart the API, the worker and the web app. Read the newest entries of
[`DEVELOPMENT_LOG.md`](DEVELOPMENT_LOG.md) first for anything you need to do by hand.

## Troubleshooting

| You see | Likely cause |
|---|---|
| Every request fails and the log says `DATABASE_ROLE is set to ... but the database would not switch to it` | your database was created before the role existed: run the command in step 6, or remove `DATABASE_ROLE` from `.env` |
| API can't connect to the database | `docker compose ps`; the database is on port **15433**, so make sure `DATABASE_URL` in `.env` says 15433 |
| 503 "Authentication is not configured" | `SUPABASE_URL` is empty; set it and restart the API |
| Sign-in page loads but nothing works | `apps\web\.env.local` is missing, or was changed after `npm run dev` started: restart it |
| Sync or indexing stuck on "Queued…" | the worker isn't running or can't reach Redis |
| 503 "job queue is not reachable" | Redis is down: `docker compose up -d` |
| AI features fail with a quota message | free tiers allow few requests per day (Gemini's free tier is about 20 per model); wait, or use a paid key |
| "Missing settings: ..." | fill in `.env`, then restart the API **and** the worker |
| Port already in use | something else holds 3001, 8001, 15433 or 6380; stop it or change the port in `docker-compose.yml`, `.env` and the commands |
| Docker: the `migrate` container exits with an error | `docker compose logs migrate`; usually the database role or a setting in `.env` |
| Docker: the sign-in page says Supabase isn't configured | `NEXT_PUBLIC_SUPABASE_*` are not in the root `.env`, or the web image was not rebuilt: add `--build` |
| Docker: GitHub features say the private key is missing | `GITHUB_APP_PRIVATE_KEY_PATH` in `.env` must be the full path of the `.pem` file; fix it, delete any empty folder Docker made at the wrong path, then `docker compose --profile app up -d` |

More detail per feature: [`INDEXING.md`](INDEXING.md), [`ASK.md`](ASK.md), [`REVIEWS.md`](REVIEWS.md),
[`CI.md`](CI.md), [`USAGE.md`](USAGE.md).
