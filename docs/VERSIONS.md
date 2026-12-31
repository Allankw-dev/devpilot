# Versions

Last updated on 2026-12-30. Exact API pins live in `apps/api/requirements.lock`,
web pins in `apps/web/package-lock.json`. Bump deliberately, then re-run CI.

## Runtime
| Tool | Version |
|---|---|
| Python | 3.12 |
| Node.js | 22 LTS |
| PostgreSQL | 16 (`pgvector/pgvector:pg16`) |
| Redis | 7 |

## Docker base images (pinned by digest in the Dockerfiles, checked 2026-12-09)
| Image | Tag |
|---|---|
| API (`apps/api/Dockerfile`) | `python:3.12.16-slim-bookworm` |
| Web (`apps/web/Dockerfile`) | `node:22.23.5-bookworm-slim` |

## Server images (pinned by digest in `infra/server/compose.yml`, checked 2026-12-13)
| Image | Tag |
|---|---|
| HTTPS proxy | `caddy:2.11.7-alpine` |
| PostgreSQL with pgvector | `pgvector/pgvector:0.8.7-pg16` |
| Redis | `redis:7.4.12-alpine` |

## Check tools (pinned by digest in `infra/checks`, checked 2026-12-14)
| Tool | Tag |
|---|---|
| Load | `grafana/k6:2.4.0` |
| Secrets in git | `zricethezav/gitleaks:v8.30.1` |
| Known vulnerabilities | `aquasec/trivy:0.77.0` |
| Attack | `zaproxy/zap-stable:2.17.1` |

## API image
The API image installs `apps/api/requirements.runtime.lock`: the same pins as `requirements.lock`
without the dev tools, with hashes. Regenerate both together after a dependency change:

```powershell
cd apps\api
uv pip compile pyproject.toml --extra dev --universal --python-version 3.12 -o requirements.lock
uv pip compile pyproject.toml --universal --python-version 3.12 -c requirements.lock --generate-hashes -o requirements.runtime.lock
```

A test (`tests/test_deployment_files.py`) fails if the two disagree.

## API (apps/api)
| Package | Version |
|---|---|
| fastapi | 0.168.0 |
| uvicorn | 0.56.0 |
| pydantic / pydantic-settings | 2.14.4 / 2.16.4 |
| SQLAlchemy | 2.1.10 |
| alembic | 1.20.1 |
| psycopg | 3.3.10 |
| redis (client) | 6.4.0 |
| pgvector (client) | 0.5.1 |
| PyJWT / cryptography (tokens; workspace AI keys) | 2.15.1 / 50.0.2 |
| httpx (GitHub client) | 0.29.0 |
| google-genai (Gemini) | 3.12.0 |
| sentry-sdk (optional crash reports) | 3.1.0 |
| anthropic (optional provider) | 2.25.0 |
| httpx2 (dev: starlette TestClient) | 2.18.1 |
| celery[redis] | 5.7.0 |
| celery-types (dev, type stubs) | 0.26.0 |
| ruff / mypy / pytest | 0.17.8 / 1.20.2 / 9.2.0 |

Updated in December 2026 within the same major versions: uvicorn, pydantic, pydantic-settings,
psycopg, ruff, certifi, idna, charset-normalizer, PyYAML, google-auth. Not moved, on purpose:
redis 8, cryptography 51, mypy 2 and python-dateutil 4 are new major versions
(capped in `pyproject.toml`). fastapi, httpx, httpx2, google-genai and anthropic change often between minor versions,
so they were moved together in their own update on 2026-12-14, with the full test suite, and again on 2026-12-30.
SQLAlchemy moved to 2.1 on 2026-12-30 (capped below 2.2). Its types can't see through `case`, subquery columns
or pgvector distances, so a query that selects one says its type (`total: ColumnElement[int] = ...`).
pytest moved to 9 on 2026-12-30: 8.4.2 has a known vulnerability (PYSEC-2026-1845), fixed in 9.0.3.

**Dependabot's Python pull requests change only `uv.lock`, which nothing installs from.** Merging one updates nothing:
take its version number and regenerate the two `requirements` files as above, with `-P name==version` on the first command.

## Web (apps/web)
| Package | Version |
|---|---|
| next | 16.5.3 |
| react / react-dom | 19.x |
| tailwindcss / @tailwindcss/postcss | 4.3.x |
| tailwind-merge | 3.x |
| typescript | 6.0.x (kept below 6.1: eslint-config-next 16.5.3 supports `>=4.8.4 <6.1.0`; 7.0.2 broke `npm ci` in Docker and `npm run lint`, so it was rolled back in December 2026 and Dependabot skips it) |
| @tanstack/react-query | 5.x |
| zustand | 5.x |
| @supabase/supabase-js / @supabase/ssr | 2.121.0 / 0.12.7 |
| eslint / eslint-config-next | 9.x / 16.5.3 (not 10: the import, jsx-a11y and react plugins that eslint-config-next 16.5.3 brings support up to 9; Dependabot skips it) |
| lucide-react (icons) | 1.x |
| @sentry/browser (optional crash reports) | 11.30.x |
| motion (springs and scroll position, home page) | 15.0.4 |
| lenis (smooth wheel scrolling, home page) | 1.3.32 |
| three / @types/three (3D illustration, home page; loaded after the page) | 0.188.0 |
| @vercel/analytics (visits, only on the live site at Vercel) | 2.0.1 |
| @vercel/speed-insights (loading times, only on the live site at Vercel) | 2.1.1 |
| @testing-library/jest-dom (dev) | 8.x |

Tailwind 4 is configured in CSS (the `@theme` block in `app/globals.css`), and `tailwind-merge` 3 matches
it. Next 16 renamed `middleware.ts` to `proxy.ts` and dropped `next lint`, so `npm run lint` runs
`eslint .` with the flat config in `eslint.config.mjs`. Node 20.9 or newer is required.
Celery runs the worker; pgvector stores the 768-dimension code embeddings (HNSW, cosine).

Model names are never pinned in code (see `docs/AI.md`). `google-genai` and `anthropic` pull in
`httpx2`, which makes `starlette.testclient` use it instead of `httpx`, so the tests import
`httpx2` types for TestClient responses.

GitHub REST API version is pinned to `2022-11-28` (setting `GITHUB_API_VERSION`).
GitHub released `2026-03-10` with breaking changes; upgrade deliberately, not by accident.
GitHub syncs, indexing, pull request reviews and CI analyses run as Celery jobs (or inline with
`JOB_BACKEND=inline`). Phase 8 (CI analysis) added no new dependencies.

## CI tooling
| Tool | Version |
|---|---|
| pip-audit (`.github/workflows/security.yml`) | 2.9.0 |
