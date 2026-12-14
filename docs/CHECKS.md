# Load and security checks

Run these on your own computer before a release, or after a change to sign-in, the database or the Docker images. They need
Docker Desktop and about 8 GB of free disk space, most of it for the attack tool.

```powershell
cd C:\path\to\devpilot
.\infra\checks\checks.ps1 load
.\infra\checks\checks.ps1 security
.\infra\checks\checks.ps1 attack
```

`all` runs the three, and `clean` deletes everything they made. If Windows refuses to run the script, start it with
`powershell -ExecutionPolicy Bypass -File infra\checks\checks.ps1 load`.

**`load` and `attack` never touch your own DevPilot.** They start a copy with its own database, 300 made-up people and a new
password each time, on a network with no way out to the internet. It is deleted at the end. **Never point these tools at
a service you don't run**, such as Supabase, GitHub or your hosting provider: they have their own rules for this.

## load

Signed-in people open the dashboard, pull requests, a review, the dependency graph, CI runs, issues and analytics, with 1 to 4
seconds between pages. Real people read longer than that, so the same server copes with more of them than the number here.

| Option | |
|---|---|
| `-People 100` | how many at the same time, up to 300 (30 if you leave it out) |
| `-Processes 2` | API processes, with a processor each (`WEB_CONCURRENCY`, see [`OPERATIONS.md`](OPERATIONS.md)) |

It passes when fewer than 1% of requests fail, 95% of pages answer within a second, and **nobody is ever shown another
workspace's data**: each person also asks for someone else's dashboard, pull request and graph, and must be refused.

Not measured: anything that waits for GitHub or an AI provider (changed files, merge brief, Impact, reviews, Ask), indexing, the
web app itself, and the network between people and the server.

Measured on 2026-12-14 (Windows 11, Docker Desktop, one processor for the API process and one for PostgreSQL, 60 made-up
workspaces with 366,000 rows, other programs running):

| People at once | API processes | Half of the pages within | 95% within | Failed |
|---|---|---|---|---|
| 30 | 1 | 0.04 s | 0.17 s | 0 |
| 100 | 1 | 3.0 s | 5.4 s | 0 |
| 100 | 2, with 2 processors | 1.1 s | 4.0 s | 0 |

So one process is comfortable with 30 people who never stop clicking, and slow but steady with 100. Before 2026-12-14, 100 people
froze it and 53% of the requests failed. A cloud server's processors are different: measure there before you rely on this.

## security

- **Secrets** in every commit ever made (gitleaks). Values stay hidden in the output. Our tests contain made-up keys; each is
  listed in `infra/checks/gitleaks.toml` by its exact value. Never add a whole folder there.
- **Known vulnerabilities** in both Docker images (Trivy): high and critical ones that have a fix. Usually the answer is to
  rebuild with `docker compose --profile app build --no-cache --pull`, or to take a newer base image.
- **Workspace isolation** on a real PostgreSQL: the tests that are skipped in a normal run.

## attack

OWASP ZAP signs in as the owner of a made-up workspace and sends hostile input to every address of the API, with real ids so
that it gets past "not found". Then it looks at the web app without attacking it. Reports: `infra/checks/results/`.

It passes when ZAP finds no medium or high risk beyond the ones we know and accept (listed in `checks.ps1`), no request made
the API answer 500, and at least 100 requests really got through: a test that never got in would find nothing either.

It is a machine looking for known patterns. It doesn't replace a person who tries to break in, and it says nothing about GitHub,
Supabase, the server's own settings or the AI features, which need a provider. Teams, invitations and conversations are attacked
without a real id, because the made-up data has none.
