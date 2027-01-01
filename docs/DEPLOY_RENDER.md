# Deploying DevPilot on Render

This puts DevPilot on the internet with HTTPS, from the `main` branch of your GitHub repository,
using the Blueprint in `render.yaml`. It takes about an hour the first time. You need accounts at
Render, Supabase (already set up for sign-in, `docs/AUTH.md`) and GitHub (the GitHub App,
`docs/GITHUB.md`). The server needs no AI key: each workspace adds its own.

This setup uses paid plans. To try DevPilot online for free, with limits, see
[`DEPLOY_RENDER_FREE.md`](DEPLOY_RENDER_FREE.md).

What Render runs:

| Name | What | Plan in `render.yaml` |
|---|---|---|
| `devpilot-web` | the web app people open | Starter web service |
| `devpilot-api` | the API; prepares the database before each deploy | Starter web service |
| `devpilot-worker` | background jobs: indexing, reviews, CI analyses, GitHub syncs | Starter worker |
| `devpilot-redis` | job queue and rate limits, private | Starter Key Value |
| `devpilot-db` | PostgreSQL 16 with pgvector, private | Basic 256 MB |

Everything is in Frankfurt, the closest Render region to East Africa. A database's region can't
be changed later. Render shows the monthly price of each part before you approve the Blueprint;
check [render.com/pricing](https://render.com/pricing) too. The paid plans are deliberate: free web
services sleep after 15 minutes without traffic, free databases are deleted after 30 days and have
no backups, and background workers have no free plan.

Until you buy a domain, the addresses are Render's: `https://devpilot-web.onrender.com` and
`https://devpilot-api.onrender.com`. If a name is taken, Render adds a few characters; use the
addresses Render shows on each service's page wherever this guide says "web address" or "API
address".

## 1. Put the code on `main`

Render deploys `main`. Merge your working branch into `main` on GitHub (a pull request), so
`render.yaml` is on `main`. From then on, every push to `main` that changes `apps/web` or
`apps/api` deploys the part it changed.

## 2. Create the settings group (your secrets)

Secrets never go in `render.yaml`. In the Render dashboard: **Environment Groups**, **New
Environment Group**, name it exactly `devpilot-settings`, and add these. Each line is
`NAME=what to put`.

<!-- devpilot-settings -->
```
SUPABASE_URL=https://<your project>.supabase.co
SUPABASE_PUBLISHABLE_KEY=<Supabase, Project Settings, API Keys; public, lets people delete their account (AUTH.md, step 8)>
GITHUB_APP_ID=<from the GitHub App's page>
GITHUB_APP_SLUG=<the app's URL name>
GITHUB_CLIENT_ID=<from the GitHub App's page>
GITHUB_CLIENT_SECRET=<generate one on the GitHub App's page>
GITHUB_WEBHOOK_SECRET=<a long random string, the same one you give GitHub in step 5>
GITHUB_APP_PRIVATE_KEY=<the whole .pem file's text, BEGIN and END lines included>
LLM_PROVIDER=gemini
SECRETS_ENCRYPTION_KEY=<generate one as docs/AI.md says, "Workspace keys", and keep a copy>
GEMINI_MODEL=<a current Gemini model name>
GEMINI_EMBEDDING_MODEL=<a current Gemini embedding model name>
```

Optional, the same way (each is explained in `.env.example`):

```
SUPABASE_JWT_SECRET=<only for old Supabase projects that sign with HS256>
AI_ORG_DAILY_TOKEN_LIMIT=<a daily token budget per workspace; 0 is off>
AI_MAX_CONCURRENT_CALLS=<a cap on AI calls at once across the API and worker; 0 is off>
ANTHROPIC_MODEL=<the Claude model offered to a workspace that adds an Anthropic key>
GROQ_MODEL=<the same for Groq>
OPENROUTER_MODEL=<the same for OpenRouter>
SENTRY_DSN=<crash reports: docs/ERROR_TRACKING.md>
```
<!-- devpilot-settings -->

If Render's editor won't take the private key's line breaks, put it on one line with `\n` where
each line break was; the API accepts both.

**No `*_API_KEY` for an AI provider is listed, on purpose.** A workspace without a key of its own uses the
server's, so with one set here everyone who signs up would spend your quota. Without it, the pages that need AI ask a
workspace's admin to add a key under **Integrations**, while the dependency map, Impact and merge briefs
work without one. The model names stay: they are what a workspace is offered by default, and code search needs
`GEMINI_EMBEDDING_MODEL`. Your own workspace adds its key the same way. If you do want to pay for everyone's AI, add
`GEMINI_API_KEY` here and set `AI_ORG_DAILY_REQUEST_LIMIT`.

Leave email and billing out for now (steps 6 and 7).

## 3. Apply the Blueprint

**New**, **Blueprint**, pick your repository and the `main` branch. Render reads `render.yaml`,
lists the five parts, and asks for the values it can't know:

| Asked for | On | Put |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | devpilot-web | the API address, e.g. `https://devpilot-api.onrender.com` (no path, no `/` at the end) |
| `NEXT_PUBLIC_SUPABASE_URL` | devpilot-web | the same as `SUPABASE_URL` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | devpilot-web | Supabase, Project Settings, API Keys, the publishable key |
| `CORS_ORIGINS` | devpilot-api | the web address, e.g. `https://devpilot-web.onrender.com` |
| `WEB_APP_URL` | devpilot-api | the web address again (invitation links point here) |

The `NEXT_PUBLIC_*` values are public by design: they end up in the browser's JavaScript. Never
put a secret in a `NEXT_PUBLIC_` variable.

Approve, and Render creates the database and Redis, then builds the three services (the first
build takes several minutes). Before the API goes live, its pre-deploy step runs
`python -m app.db.prepare`: it creates the database role the API runs as (so PostgreSQL enforces
that one workspace can't read another's data), then applies the migrations.

If Render gave a service a different address than you typed, fix the value on the other service
(**Environment**), then redeploy it. For `devpilot-web`, use **Manual Deploy**, **Clear build
cache & deploy**: its values are compiled in at build time.

## 4. Check it's up

Open `https://<API address>/api/v1/health`. You should see `"status": "ok"`, `"database": "ok"`,
`"redis": "ok"` and `"row_level_security": "enforced"`. Anything else: see "If something fails".

Then open the web address. You'll see the sign-in page; signing in needs step 5 first.

## 5. Point Supabase and GitHub at the new addresses

**Supabase**, Authentication, URL Configuration:

- Site URL: the web address.
- Redirect URLs: add `https://<web address>/auth/callback`.
- Authentication, Providers, Email: **turn "Confirm email" on.** Invitations trust the address
  a person signed up with; without confirmation anyone could sign up as an address they don't own.

**GitHub App** (GitHub, Settings, Developer settings, GitHub Apps, your app, General):

- Homepage URL: the web address.
- Callback URL: `https://<web address>/github/callback`.
- Webhook URL: `https://<API address>/api/v1/webhooks/github`.
- Webhook secret: the same value as `GITHUB_WEBHOOK_SECRET`.

Now sign up on the web address, confirm your email, create a workspace, connect GitHub, add your AI key
under **Integrations** and index a repository. Indexing runs on the worker; its progress shows on the repository page.

## 6. Email invitations (once you own a domain)

Without email settings, invitations still work: the admin copies the link. Resend only delivers
to other people from a domain you own and have verified, so this waits for a domain. Then follow
`docs/INVITATIONS.md` ("Setting up email with Resend") and add `SMTP_HOST`, `SMTP_PORT`,
`SMTP_SECURITY`, `SMTP_USERNAME`, `SMTP_PASSWORD` and `EMAIL_FROM` to `devpilot-settings`.
Changing a group restarts the services that use it.

## 7. Billing (once you own a domain)

Paddle reviews your website before it allows live payments, so this also waits for a domain.
Start in Paddle's sandbox (`docs/BILLING.md`, "Setting it up"):

- Add `BILLING_PROVIDER=paddle` and the `PADDLE_*` settings to `devpilot-settings`.
- On `devpilot-web`, add `NEXT_PUBLIC_BILLING_PROVIDER=paddle` (Environment), then **Clear build
  cache & deploy**. This shows the Plan and billing card and lets Paddle's checkout through the
  web app's Content-Security-Policy.
- In Paddle, the notification destination is `https://<API address>/api/v1/webhooks/paddle`.
- Open a sandbox checkout once and look in the browser console for CSP errors: Paddle's checkout
  has not been checked in a browser yet.

## A custom domain later

Add it on each web service (**Settings**, **Custom Domains**): for example `app.yourdomain.com`
for devpilot-web and `api.yourdomain.com` for devpilot-api. Render issues the certificates. Then
change every address from steps 3 and 5 to the new ones, and rebuild devpilot-web.

## Updating

Merge to `main`. Render rebuilds what changed. The API's pre-deploy step migrates the database
before the new API goes live; if it fails, the old release keeps running. The worker deploys on
its own and can start a moment before the migration finishes; a job that fails then is retried
or can be started again.

## Backups

Render backs up paid databases continuously: you can restore to any point in the last 3 days on
Render's Hobby workspace plan, 7 days on Pro and above (Render dashboard, the database,
**Recovery**). Render also keeps the logical backups you export for seven days. Restoring creates
a new database; point `devpilot-db` users at it as Render's recovery page describes.

## If something fails

- **The API's deploy fails in "pre-deploy".** Open the deploy's log; lines start with `prepare:`.
  - *"The database user may not create roles"*: Render's database user couldn't create the
    role the API runs as. This hasn't happened in testing; don't remove `DATABASE_ROLE` (the API
    won't start in production without it, by design). Report the log line and keep the previous
    release running.
  - A migration error: the message names the migration. The database is unchanged by a failed
    migration (each runs in a transaction).
- **The API starts and stops with "Refusing to start with ENVIRONMENT=production".** The message
  lists each unsafe setting by name (never its value), for example a `CORS_ORIGINS` that isn't
  `https://`. Fix it under the API's Environment.
- **`/api/v1/health` says `"redis": "error"` or `"database": "error"`.** Check that the API and
  worker have `DATABASE_URL` and `REDIS_URL` from the Blueprint (they're filled in by Render, not
  by you).
- **Sign-in sends you to localhost.** The Supabase Site URL or Redirect URLs still point at your
  laptop (step 5).
- **The browser says the API is blocked by CORS.** `CORS_ORIGINS` on devpilot-api must be the web
  address exactly: `https://`, no path, no `/` at the end.
- **Repositories never finish indexing.** Look at devpilot-worker's logs. It needs the same
  `devpilot-settings` group as the API.

## What `render.yaml` doesn't do yet

- No uptime alerts. Crash reports are optional ([`ERROR_TRACKING.md`](ERROR_TRACKING.md)).
- No staging environment: `main` goes straight to production.
- One instance of each service. The API and worker can be scaled up on Render later; the rate
  limits and AI caps live in Redis, so they hold across instances.
