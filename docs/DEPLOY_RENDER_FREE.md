# Deploying DevPilot free: Render and Neon

This puts DevPilot on the internet with HTTPS without paying, using `render.free.yaml`. It is for
showing DevPilot to a few developers. For anything more, use the paid Render setup
([`DEPLOY_RENDER.md`](DEPLOY_RENDER.md)) or one server ([`DEPLOY_SERVER.md`](DEPLOY_SERVER.md)).
It takes about an hour the first time.

| Part | Where | Free plan limits that matter |
|---|---|---|
| the web app people open | Render web service `devpilot-web` | 512 MB, 0.1 CPU; sleeps after 15 minutes without visitors |
| the API, which also runs the background jobs | Render web service `devpilot-api` | the same |
| rate limits | Render Key Value `devpilot-redis` | small, kept in memory only |
| the database | Neon | 1 GB, 100 compute hours a month; sleeps after 5 minutes idle |

What that means for the people using it:

- **The first visit after a quiet spell takes a minute or two** while Render wakes the services: the API
  checks the database each time it starts (79 seconds in the trial below).
- **Background jobs run inside the API** (`JOB_BACKEND=inline`): there is no free worker. Indexing,
  reviews, CI analyses and GitHub syncs are slower than with a worker, and a job that is running
  when the API restarts or goes to sleep is lost: start it again from its page. Keep the page open
  while a repository indexes; the page asking for progress keeps the API awake.
- **GitHub's events can arrive while the API sleeps.** GitHub gives up after a few seconds, so a new
  pull request may only show after **Sync now**.
- **A very large repository may not fit in 512 MB** while it is indexed. Try a small one first.

Neither Render nor Neon asks for a card for these free plans (Render didn't for this repository's
owner; check when you sign up). Render's free database is not used on purpose: it is deleted after
30 days.

## 1. The database at Neon

1. Sign up at [neon.com](https://neon.com) (GitHub sign-in works).
2. Create a project: name `devpilot`, **Postgres 16**, region **AWS Europe Central 1 (Frankfurt)**,
   next to Render's Frankfurt services.
3. Keep the compute small, so the 100 free compute hours last: on the project's **Branches** page,
   open `production` (or `main`), edit its compute and set autoscaling to **0.25 CU** at most.
4. Press **Connect**. Turn **Connection pooling off** and copy the connection string. It starts
   `postgresql://neondb_owner:` and ends with `?sslmode=require...`. The API switches every
   connection to a role without rights to skip row-level security, which needs a direct connection,
   not the pooled one.

That string holds the database password: keep it in a password manager, and paste it only into
Render (step 3).

## 2. The settings group and a GitHub App

Create the GitHub App and the `devpilot-settings` group exactly as in
[`DEPLOY_RENDER.md`](DEPLOY_RENDER.md), step 2. Make a **second** GitHub App for this address rather
than changing the one you develop with: an app has one webhook address. Its URLs can be
placeholders for now (step 5 sets them).

## 3. Apply the Blueprint

In Render: **New**, **Blueprint**, pick the repository, branch `main`, and in **Blueprint Path**
type `render.free.yaml`. Render lists three parts, all on the Free plan, and asks for:

| Asked for | On | Put |
|---|---|---|
| `DATABASE_URL` | devpilot-api | Neon's connection string from step 1 |
| `CORS_ORIGINS` | devpilot-api | the web address, e.g. `https://devpilot-web.onrender.com` |
| `WEB_APP_URL` | devpilot-api | the web address again |
| `NEXT_PUBLIC_API_URL` | devpilot-web | the API address, e.g. `https://devpilot-api.onrender.com` (no path, no `/` at the end) |
| `NEXT_PUBLIC_SUPABASE_URL` | devpilot-web | the same as `SUPABASE_URL` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | devpilot-web | Supabase, Project Settings, API Keys, the publishable key |

Approve. The first builds take several minutes. Free services have no pre-deploy step, so the API
prepares the database itself each time it starts (`python -m app.serve`): it creates the role the
API runs as, applies migrations, and only then starts. Its log shows `prepare: role
'devpilot_app' is ready` and `prepare: migrations applied`.

If Render gave a service another address than you typed (it adds characters when a name is taken),
fix the value on the other service (**Environment**) and redeploy it. For `devpilot-web` use
**Manual Deploy**, **Clear build cache & deploy**: its values are compiled in.

## 4. Check it's up

Open `https://<API address>/api/v1/health`. The first start applies every migration and took about 2.5
minutes in the trial below. You should see
`"status": "ok"`, `"database": "ok"`, `"redis": "ok"` and `"row_level_security": "enforced"`.

## 5. Point Supabase and the GitHub App at the addresses

As in [`DEPLOY_RENDER.md`](DEPLOY_RENDER.md), step 5: the Supabase Site URL and redirect URL, "Confirm
email" on, and the GitHub App's homepage, callback and webhook URLs and webhook secret.

Then sign up on the web address, create a workspace, connect GitHub, add your own AI key under
**Integrations** and index a small repository.

## Updating

Merge to `main`. Render rebuilds what changed; the new API prepares the database before it starts,
and the old one keeps serving until the new one answers its health check. If preparing fails, the
new release never starts.

## Backups

Neon keeps a short history of the database that you can restore from (the project's **Restore**
page; how far back depends on Neon's current free plan). Nothing else backs it up: before relying
on it, plan the move to a paid setup or to one server.

## If something fails

- **The API's deploy fails and its log has a line starting with `prepare:`.**
  - *"The database user may not create roles"*: `DATABASE_URL` must use the owner Neon made for
    the project (`neondb_owner`), not a role you added with fewer rights.
  - A migration error names the migration; the database is unchanged by a failed migration.
- **`/api/v1/health` shows `"database": "error"`.** Check `DATABASE_URL`: the direct string, not
  the pooled one, with its `?sslmode=require` ending. In Neon, check the project isn't over its
  compute hours (**Usage**); it is stopped until the next month if it is.
- **The service restarts with "Ran out of memory".** It happened while indexing: try a smaller
  repository, or move to a paid plan.
- Everything else is as in [`DEPLOY_RENDER.md`](DEPLOY_RENDER.md), "If something fails".

## What was checked

On 2026-12-18, on this computer, without Render or Neon: `render.free.yaml` against Render's
published Blueprint schema, and the API image started with `python -m app.serve` under the free
plan's limits (512 MB, 0.1 CPU) against PostgreSQL 16 whose login user has Neon's kind of rights
(may create roles and skip row-level security, not a superuser):

| | Result |
|---|---|
| first start, empty database | ready after 145 s; role made, migrations applied; 104 MB in use |
| second start, already prepared | ready after 79 s; 83 MB |
| health | database, Redis ok; `row_level_security: enforced`; the API runs as `devpilot_app`, which can't skip it |
| a preparation that fails | the API doesn't start (exit code 1) |
| the web image under the same limits | the sign-in page answered after 21 s; 49 MB |

Render's free CPU may be faster or slower than this machine's 0.1 CPU limit.

**Not checked yet:** a real deploy on Render and Neon.
