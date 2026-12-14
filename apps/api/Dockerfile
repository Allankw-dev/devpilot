# syntax=docker/dockerfile:1
#
# The DevPilot API image. One image, three jobs (see docker-compose.yml):
#   API:        the default command (uvicorn)
#   worker:     celery -A app.jobs.celery_app worker --loglevel=info
#   migrations: alembic upgrade head
#
# Configuration comes from environment variables only (docs/SELF_HOSTING.md). Nothing secret is
# baked in: .env files, keys and tests are excluded by .dockerignore.
#
# The base image is pinned by version and digest (docs/VERSIONS.md); Dependabot proposes updates.
ARG PYTHON_IMAGE=python:3.12.16-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64

# ---- build: install the pinned, hash-checked dependencies into a virtual environment ----
FROM ${PYTHON_IMAGE} AS build
ENV PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1
RUN python -m venv /opt/venv
ENV PATH=/opt/venv/bin:$PATH
COPY requirements.runtime.lock /tmp/requirements.runtime.lock
# --require-hashes: pip refuses any file whose hash isn't in the lockfile.
RUN pip install --require-hashes --only-binary=:all: -r /tmp/requirements.runtime.lock

# ---- runtime: the venv and the code, owned by root and run by an unprivileged user ----
FROM ${PYTHON_IMAGE} AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH=/opt/venv/bin:$PATH
# The pinned base image is as old as its pin: add the security fixes Debian has made since.
RUN apt-get update && apt-get upgrade -y --no-install-recommends && rm -rf /var/lib/apt/lists/*
RUN groupadd --system --gid 10001 devpilot \
    && useradd --system --uid 10001 --gid devpilot --no-create-home \
       --home-dir /nonexistent --shell /usr/sbin/nologin devpilot
COPY --from=build /opt/venv /opt/venv
WORKDIR /app
COPY alembic.ini ./
COPY alembic ./alembic
COPY app ./app
# The code stays owned by root: the process can read it but not change it.
USER 10001:10001
EXPOSE 8000
# WEB_CONCURRENCY sets the number of uvicorn worker processes (default 1).
# --no-access-log: the app writes its own line per request, without the query string.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-server-header", "--no-access-log"]
