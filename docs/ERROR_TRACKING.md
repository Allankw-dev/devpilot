# Error tracking

DevPilot can report its crashes to [Sentry](https://sentry.io), so you hear about them without reading logs. It is
**off until you set a DSN** (Sentry's name for a project's address), and then nothing changes for the people using it.

## What is sent, and what never is

DevPilot handles private code, prompts and tokens, so a report is built from a fixed list of fields. Anything not on the
list stays out, including whatever a future version of Sentry's library starts to collect.

| Sent | Never sent |
|---|---|
| the kind of error (`KeyError`) and where in DevPilot's code it happened (file, function, line) | the values of variables, and lines of code |
| the route or page as a pattern: `POST /api/v1/orgs/{org_id}/invitations`, `/repositories/[id]` | the real address, its ids, the query string and the part after `#` |
| the request id, which finds the full error in the server's log | headers, cookies, request bodies, database queries and their values |
| the log line's fixed text: `Indexing crashed for repository %s` | what stood in place of `%s`, and other libraries' log text |
| the environment and, for the API and worker, the version | who was signed in, their email address or IP address |
| for browser crashes, the browser's name and version | prompts, answers, repository content, tokens and keys |

**An error's own message is left out too**, because it often repeats data ("could not find someone@example.com"). The
exceptions are a short list of wordings that Python and browsers use about broken code, such as `'NoneType' object has no
attribute 'plan'` or `x is not a function`, and React's error numbers. For everything else, search the server's log for the
request id ([`OPERATIONS.md`](OPERATIONS.md)).

Only errors are sent: no log lines, performance traces, page views or session recordings.

- **API and worker** (`apps/api/app/core/error_tracking.py`): every error-level log line is reported once. That is where a
  crashed request or job already ends up. Refused requests (4xx) and an AI provider being busy are not errors. Reports go out
  in the background; if Sentry is down they are lost and nobody waits.
- **Browser** (`apps/web/lib/error-tracking.ts`): pages that crash and errors nothing handled. Sentry's code is downloaded
  only when the first one happens. At most five reports per page load. Browser extensions, lost connections and the API's
  own answers are ignored. An ad blocker can stop these reports.

## Setting it up

1. In Sentry, create two projects: `devpilot-api` (platform **FastAPI**) and `devpilot-web` (platform **Browser JavaScript**).
   Skip the code Sentry then shows; DevPilot has its own.
2. Copy each project's DSN (**Project Settings**, **Client Keys (DSN)**).
3. Set them:

| Setting | Value | Where |
|---|---|---|
| `SENTRY_DSN` | the DSN of `devpilot-api` | the API and the worker. Render: the `devpilot-settings` group. One server: its `.env`. Your computer: `.env` |
| `NEXT_PUBLIC_SENTRY_DSN` | the DSN of `devpilot-web` | the web app's **build**. Render: the Environment of `devpilot-web`, then **Clear build cache & deploy**. Vercel: **Environment Variables**, then redeploy. Docker and one server: the same `.env`, then build again |

The web DSN is public: every visitor's browser gets it, and it can only be used to send reports. Keep the API's DSN private,
so nobody can fill your project with fake ones.

A mistyped `SENTRY_DSN` stops a production API from starting, with a message that names the setting. Elsewhere it is a
warning in the log and nothing is reported.

**Source maps.** With `NEXT_PUBLIC_SENTRY_DSN` set, the web app also serves its source maps, and Sentry fetches them to show
real file names instead of minified code. They let anyone read the web app's source. DevPilot's is public already; if you
run a private fork, know this before you turn it on.

## Checking that it works

In the API's container or virtual environment, with `SENTRY_DSN` set:

```powershell
python -m app.send_test_error
```

It sends one test error through the same filter, waits for Sentry's answer and says whether it was accepted. The error
appears in Sentry as `ErrorTrackingTest` within a minute.

## Known limits

- Only the browser reports the web app. If a page fails on the web server, the visitor sees an error page with a code, and
  that code is in the report and in the web server's log. A failure before any page is sent is only in the log.
- An error while the API is starting is only in the log: the host shows it as a failed deploy.
- Sentry's free plan has a monthly limit on reports. Past it, Sentry drops them until the next month.
