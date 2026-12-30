# Operations

How to tell whether DevPilot is healthy, and how to follow one request through the logs. Deployment,
backups and recovery are **not documented yet** (see [`ROADMAP.md`](../ROADMAP.md)).

## Health endpoints

All under `/api/v1`, with no sign-in needed.

| Endpoint | Checks | Status codes | Use it for |
|---|---|---|---|
| `/health/live` | nothing but that the process answers | 200 | a supervisor deciding whether to restart the API |
| `/health/ready` | PostgreSQL and Redis | 200 `ready`, 503 `not_ready` | a load balancer deciding whether to send traffic |
| `/health` | PostgreSQL and Redis, plus product, environment and whether row-level security is enforced | 200 `ok`, 503 `degraded` | the status panel in the web app |

Liveness deliberately ignores the database and Redis: if it didn't, a database outage would make a
supervisor restart perfectly healthy API processes.

Readiness reports `database` and `redis` as `ok` or `down` and never the reason. The reason is in
the log. It does **not** check that a worker is running, that migrations are applied, or that the AI
provider answers.

```powershell
curl.exe -i http://localhost:8001/api/v1/health/ready
```

## Request ids

Every response has an `X-Request-ID` header, and every log line written while handling that request
carries the same `request_id`. When something fails with a 500, the message names the id:

```
Internal server error (request id: 8dc0ad9b5e7e4868b25e18d0ac25e668)
```

The web app shows that text, so a user can quote it and you can search for it. To follow a request,
save the API output to a file and search for the id:

```powershell
uvicorn app.main:app --reload --port 8001 --no-access-log 2>&1 | Tee-Object api.log
Select-String -Path api.log -Pattern "8dc0ad9b5e7e4868b25e18d0ac25e668"
```

`--no-access-log` switches off uvicorn's own non-JSON access lines, because the app writes its own.

## Log format

One JSON object per line:

```json
{"ts": "2026-11-24T09:03:26.911000+00:00", "level": "INFO", "logger": "app.request", "message": "request", "request_id": "ff679b8d5fee49fba438c2ca6c7936cb", "http": {"method": "GET", "path": "/api/v1/nope", "status": 404, "duration_ms": 72.0}}
```

- `request_id` is present only on lines written while handling a request (not in worker jobs).
- `http` is present only on the access line. It never holds the query string, headers or body.
- `audit` is present only on `app.audit` lines, one per audit-log event, with ids and the action but
  no names or emails (see [`AUDIT.md`](AUDIT.md)). Its `request_id` matches the audit entry's.
- Health probes are logged at `DEBUG`; set `LOG_LEVEL=DEBUG` to see them.
- A failed health check is one `WARNING` line naming the error class. The traceback is at `DEBUG`.

## Settings that affect operations

| Setting | Default | Effect |
|---|---|---|
| `ENVIRONMENT` | `development` | `production` turns on HSTS and switches off the API docs |
| `LOG_LEVEL` | `INFO` | `DEBUG` also shows probes and health-check tracebacks |
| `SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN` | none | report crashes of the API and worker, and of the browser, to Sentry ([`ERROR_TRACKING.md`](ERROR_TRACKING.md)) |
| `DB_CONNECT_TIMEOUT_SECONDS` | `5` | how long a database connection attempt may take |
| `DATABASE_ROLE` | none | run every database connection as this unprivileged role, so row-level security applies (`/health` shows `row_level_security`) |
| `AI_ORG_DAILY_REQUEST_LIMIT` | `0` | cap on AI requests (Ask, search, reviews, CI analyses, plans, drafts and starting an index) per workspace per UTC day; 0 is no cap |
| `AI_ORG_DAILY_TOKEN_LIMIT` | `0` | AI tokens per workspace per UTC day, indexing included; 0 is no budget (`docs/USAGE.md`) |
| `AI_MAX_CONCURRENT_CALLS` | `0` | AI provider calls running at once across all servers and workers, held in Redis; 0 is no cap |
| `AI_CALL_WAIT_SECONDS` | `20` | how long a call waits for a free slot before it is refused as busy |
| `BILLING_PROVIDER` | `none` | `paddle` turns on plans and plan limits ([`BILLING.md`](BILLING.md)); the plan then sets the daily AI request cap and token budget |
| `PADDLE_ENVIRONMENT` | `sandbox` | `production` once Paddle has approved the account; the keys differ between the two |
| `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET` | none | server secrets. Without the webhook secret `POST /webhooks/paddle` answers 503 |
| `PADDLE_WEBHOOK_TOLERANCE_SECONDS` | `300` | how far a webhook's signed timestamp may be from the server's clock |
| `WEB_APP_URL` | the first CORS origin | where invitation links point; must be `https://` in production |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURITY`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `EMAIL_FROM` | none, `587`, `starttls` | email for invitations ([`INVITATIONS.md`](INVITATIONS.md)). Unset: no email, admins copy links. `SMTP_SECURITY=none` stops a production API from starting |
| `INVITATION_EXPIRY_DAYS` | `7` | how long an invitation link works (1 to 30) |
| `INVITE_RATE_LIMIT_PER_MINUTE`, `INVITE_ORG_DAILY_LIMIT` | `10`, `50` | invitations per admin per minute, and per workspace per UTC day |

## Tables that grow

- `audit_logs` grows with activity and is kept until the workspace is deleted. There is no retention
  setting yet.
- `invitations` keeps one row per invitation ever sent, accepted and withdrawn ones included, until
  the workspace is deleted. There is no clean-up job yet; a row is a few hundred bytes.
- `subscriptions` holds at most one row per workspace that has ever paid; it is deleted with the
  workspace. Paddle event ids go in `webhook_deliveries` (prefixed `paddle:`) and are cleaned up
  with GitHub's delivery ids.
- `rate_counters` cleans itself: each new window deletes that counter's finished windows, so it holds
  roughly one row per active person and feature.

## Running in containers

`docker compose --profile app up -d --build --wait` runs the API, a Celery worker and the web app from
the images in `apps/api/Dockerfile` and `apps/web/Dockerfile` ([`SELF_HOSTING.md`](SELF_HOSTING.md)).

- **Health.** The `api` container's health check calls `/health/live`; the `web` container's fetches
  `/login`. `/health/ready` is the one to point a load balancer at, because it also checks the database and
  Redis. The worker has no health check yet (it serves no HTTP).
- **Migrations** run once in the `migrate` container before the API and worker start. Several API
  containers must not each run migrations: keep it a separate step in any other deployment.
- **Scaling.** API and worker containers scale independently. Workers: `--scale worker=N`, or raise
  `WORKER_CONCURRENCY`. API: `WEB_CONCURRENCY` sets uvicorn processes per container; several API
  containers need a load balancer in front, since Compose publishes one fixed port. The API keeps no
  request state in memory, and limits and job claims live in PostgreSQL.
- **Database connections.** Each API process works on 15 requests at a time and the rest wait their turn; it opens at
  most 20 connections (`app/db/session.py`). PostgreSQL allows 100 in all by default, workers included, so raise
  its `max_connections` before running more than 4 API processes.
- **Logs** go to standard output as JSON (the format above); `docker compose logs` reads them.

## Running on one server

`infra/server/compose.yml` runs the same images on one Linux server ([`DEPLOY_SERVER.md`](DEPLOY_SERVER.md)).

- **`sudo devpilot update`** backs up, pulls `main`, builds on the server, then runs `python -m app.db.prepare` by
  itself. Only when that works are the API, worker and web app replaced. Plain `docker compose up` doesn't run it.
- **Reachable from outside:** Caddy only. PostgreSQL and Redis are on a Docker network without a way out, and the web
  app can't reach them. `firewall.sh` keeps containers away from the cloud provider's local addresses.
- **Backups** are `pg_dump` files encrypted with GnuPG, made nightly by a systemd timer and sent to a write-only address.
  Every one is read back before it counts. `devpilot check-backup` loads one into a scratch database.
- **Logs** are capped at 30 MB per container.

## Running on Render

`render.yaml` deploys the same images to Render ([`DEPLOY_RENDER.md`](DEPLOY_RENDER.md)).

- **Before each API deploy** Render runs `python -m app.db.prepare`: it creates the unprivileged
  role `DATABASE_ROLE` names if missing (the same SQL as `infra/db/init/01-app-role.sql`) and then
  migrates. Only the API runs it, so migrations run once per release. A failure stops the deploy.
- **Health.** Render checks the API on `/health/ready`, so a release that can't reach PostgreSQL
  or Redis never takes traffic, and the web app on `/login`.
- **Private.** PostgreSQL and Key Value have empty IP allow lists: only Render services in the same
  workspace reach them.
- **Backups.** Render's point-in-time recovery on paid databases (3 or 7 days, by workspace plan).

## Not available yet

Metrics, tracing, queue-depth and worker health, database pool
monitoring, and restore tests (Render backs the database up; restoring has not been tried). They are on the roadmap, and none of them is claimed here.
