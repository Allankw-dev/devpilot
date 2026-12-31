# Deploying DevPilot free: Vercel, Render and Neon

This puts DevPilot on the internet with HTTPS without paying, using `render.free.yaml`. It is for
showing DevPilot to a few developers. For anything more, use the paid Render setup
([`DEPLOY_RENDER.md`](DEPLOY_RENDER.md)) or one server ([`DEPLOY_SERVER.md`](DEPLOY_SERVER.md)).
It takes about an hour the first time.

| Part | Where | Free plan limits that matter |
|---|---|---|
| the web app people open | Vercel, from `apps/web` | for personal, non-commercial use; doesn't sleep |
| the API, which also runs the background jobs | Render web service `devpilot-api` | 512 MB, 0.1 CPU; sleeps after 15 minutes without requests; 750 hours a month |
| rate limits | Render Key Value `devpilot-redis` | small, kept in memory only |
| the database | Neon | 1 GB, 100 compute hours a month; sleeps after 5 minutes idle |

What that means for the people using it:

- **The first visit after a quiet spell shows the page at once, but its data takes a minute or two**, while Render
  wakes the API: it checks the database each time it starts (79 seconds in the trial below).
- **The 750 hours are shared by every free web service in the Render workspace.** One service that never sleeps uses
  744 of them. When they run out, Render suspends all of them until the next month. (In
  December 2026, making a new service then failed too, without a reason given.) So don't point an uptime monitor at the API: each check wakes it. The database, the web app
  and Redis don't use these hours.
- **Each event from a connected repository wakes the API** for at least 15 minutes. Start with quiet repositories.
- **Background jobs run inside the API** (`JOB_BACKEND=inline`): there is no free worker. Indexing,
  reviews, CI analyses and GitHub syncs are slower than with a worker, and a job that is running
  when the API restarts or goes to sleep is lost: start it again from its page. Keep the page open
  while a repository indexes; the page asking for progress keeps the API awake. After a short problem, such as an AI
  provider's per-minute limit, a job is tried again by itself up to three times within 7 minutes.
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
Render (step 4).

## 2. The settings group and a GitHub App

Create the GitHub App and the `devpilot-settings` group exactly as in
[`DEPLOY_RENDER.md`](DEPLOY_RENDER.md), step 2. Make a **second** GitHub App for this address rather
than changing the one you develop with: an app has one webhook address. Its URLs can be
placeholders for now (step 6 sets them).

## 3. The web app at Vercel

Its address is needed in the next step, so this comes first. In [Vercel](https://vercel.com): **Add New**, **Project**, import
the repository, and set **Root Directory** to `apps/web`. Add these under **Environment Variables**, for Production:

<!-- vercel-settings -->
| Name | Put |
|---|---|
| `NEXT_PUBLIC_API_URL` | leave it out for now; step 4 gives it |
| `NEXT_PUBLIC_SUPABASE_URL` | the same as `SUPABASE_URL` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase, Project Settings, API Keys, the publishable key |
| `NEXT_PUBLIC_SENTRY_DSN` | optional: crash reports ([`ERROR_TRACKING.md`](ERROR_TRACKING.md)) |
| `NEXT_PUBLIC_SITE_URL` | optional, and only once step 5 passes: the web app's address, so search engines list its home page ([`MARKETING.md`](MARKETING.md)) |
| `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION` | optional: the code from Google Search Console |
<!-- vercel-settings -->

Deploy, and note the project's address, for example `https://devpilot.vercel.app`. `apps/web/vercel.json` makes Vercel build only
`main` and run in Frankfurt, next to the API. These values are compiled in: after changing one, **redeploy**.

To count visits, turn on Web Analytics: [`MARKETING.md`](MARKETING.md#counting-visits). It is optional and free.

## 4. The API at Render

In Render: **New**, **Blueprint**, pick the repository, branch `main`, and in **Blueprint Path**
type `render.free.yaml`. Render lists two parts, both on the Free plan, and asks for:

| Asked for | Put |
|---|---|
| `DATABASE_URL` | Neon's connection string from step 1 |
| `CORS_ORIGINS` | the web address from step 3, exactly: `https://`, no path, no `/` at the end |
| `WEB_APP_URL` | the web address again |

Approve. The first build takes several minutes. Free services have no pre-deploy step, so the API
prepares the database itself each time it starts (`python -m app.serve`): it creates the role the
API runs as, applies migrations, and only then starts. Its log shows `prepare: role
'devpilot_app' is ready` and `prepare: migrations applied`.

Copy the API's address from its page in Render (Render adds characters when a name is taken, as `devpilot-api` is). In Vercel,
add it as `NEXT_PUBLIC_API_URL`, without a path or a `/` at the end, and redeploy.

## 5. Check it's up

Open `https://<API address>/api/v1/health`. The first start applies every migration and took about 2.5
minutes in the trial below. You should see
`"status": "ok"`, `"database": "ok"`, `"redis": "ok"` and `"row_level_security": "enforced"`.

## 6. Point Supabase and the GitHub App at the addresses

As in [`DEPLOY_RENDER.md`](DEPLOY_RENDER.md), step 5: the Supabase Site URL and redirect URL, "Confirm
email" on, and the GitHub App's homepage, callback and webhook URLs and webhook secret.

Then sign up on the web address, create a workspace, connect GitHub, add your own AI key under
**Integrations** and index a small repository.

## Updating

Merge to `main`. Vercel rebuilds the web app, and Render the API if it changed; the new API prepares the database before it starts,
and the old one keeps serving until the new one answers its health check. If preparing fails, the
new release never starts.

## Backups

Neon keeps a short history of the database that you can restore from (the project's **Restore**
page; how far back depends on Neon's current free plan). Nothing else backs it up: before relying
on it, plan the move to a paid setup or to one server.

## If something fails

- **Every service in Render says "suspended", or the Blueprint can't create `devpilot-api`.** The workspace's 750 free hours are
  probably used up; its **Billing** page shows it. They come back at the start of the next month. Look for a service that is
  kept awake, usually by an uptime monitor.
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

The web app was moved from Render to Vercel on 2026-12-30.

**Not checked yet:** a real deploy on Vercel, Render and Neon.
