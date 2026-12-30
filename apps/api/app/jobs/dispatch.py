"""Starting background jobs from the API.

Two backends (setting JOB_BACKEND):
- celery: put the job on the Redis queue for a worker. Needs a running worker.
- inline: run it in this process right after the response. Simple, but a job is lost if the
  API restarts, and a long job occupies a server thread. For a quick start, the free hosting
  setup and tests. A short problem is tried again here too, as a worker would.
"""

import asyncio
import logging
import uuid
from collections.abc import Callable
from datetime import datetime
from functools import partial
from typing import Literal

from fastapi import BackgroundTasks
from kombu.exceptions import KombuError
from redis.exceptions import RedisError
from sqlalchemy.orm import Session, sessionmaker
from starlette.concurrency import run_in_threadpool

from app.core.config import Settings
from app.jobs.retry import retry_delay
from app.services.ci.pipeline import TransientCiError, run_analysis
from app.services.github.client import GitHubClient
from app.services.github.sync import run_sync
from app.services.indexing.pipeline import TransientIndexError, run_index
from app.services.llm.workspace import LLMGetter
from app.services.review.pipeline import TransientReviewError, run_review

logger = logging.getLogger(__name__)

# Give up quickly when Redis is down so the API answers instead of hanging.
PUBLISH_RETRY = {"max_retries": 1, "interval_start": 0, "interval_step": 0.2, "interval_max": 0.5}


# Tries after the first one: after 1, 2 and 4 minutes. Longer would not fit a free host, which puts
# the API to sleep after 15 minutes without requests.
INLINE_RETRIES = 3
TRANSIENT = (TransientCiError, TransientIndexError, TransientReviewError)
_retrying: set[asyncio.Task[None]] = set()  # the event loop itself only keeps a weak reference
_wait = asyncio.sleep


async def run_inline(job: Callable[..., str], *, retries: int = 0) -> None:
    """Run a job beside the event loop, and again later after a short problem. The wait is a task
    of its own, so it holds no thread, no request, and no server that wants to stop. If the server
    stops, the job stays "queued": people can cancel it, or start it again after a while."""
    try:
        await run_in_threadpool(job, final_attempt=retries >= INLINE_RETRIES)
    except TRANSIENT:
        task = asyncio.create_task(_run_later(job, retries))
        _retrying.add(task)
        task.add_done_callback(_retrying.discard)


async def _run_later(job: Callable[..., str], retries: int) -> None:
    await _wait(retry_delay(retries))
    await run_inline(job, retries=retries + 1)


class JobQueueUnavailable(Exception):
    """The job queue (Redis) could not be reached."""


class Jobs:
    def __init__(
        self,
        *,
        backend: Literal["celery", "inline"],
        background: BackgroundTasks,
        factory: sessionmaker[Session],
        github: GitHubClient,
        get_llm: LLMGetter,
        settings: Settings,
    ) -> None:
        self._backend = backend
        self._background = background
        self._factory = factory
        self._github = github
        self._get_llm = get_llm
        self._settings = settings

    def sync_installation(self, installation_pk: uuid.UUID, *, claim: datetime | None) -> None:
        """`claim` is the sync_started_at of a begin_sync() the caller made, or None to let the
        job claim the slot itself."""
        if self._backend == "inline":
            self._background.add_task(
                run_sync, self._factory, self._github, installation_pk, claim=claim
            )
            return
        from app.jobs.tasks import sync_installation

        self._publish(
            sync_installation,
            str(installation_pk),
            claim is not None,
            claim.isoformat() if claim is not None else None,
        )

    def index_repository(
        self, repo_id: uuid.UUID, run_id: uuid.UUID, *, map_only: str | None = None
    ) -> None:
        """`map_only`: why only the dependency map is built (see run_index), or None for both."""
        if self._backend == "inline":
            job = partial(
                run_index,
                self._factory,
                self._github,
                self._get_llm,
                self._settings,
                repo_id,
                run_id,
                map_only=map_only,
            )
            self._background.add_task(run_inline, job)
            return
        from app.jobs.tasks import index_repository

        self._publish(index_repository, str(repo_id), str(run_id), map_only)

    def review_pull_request(self, review_id: uuid.UUID, run_id: uuid.UUID) -> None:
        if self._backend == "inline":
            job = partial(
                run_review,
                self._factory,
                self._github,
                self._get_llm,
                self._settings,
                review_id,
                run_id,
            )
            self._background.add_task(run_inline, job)
            return
        from app.jobs.tasks import review_pull_request

        self._publish(review_pull_request, str(review_id), str(run_id))

    def analyze_ci_run(self, analysis_id: uuid.UUID, run_id: uuid.UUID) -> None:
        if self._backend == "inline":
            job = partial(
                run_analysis,
                self._factory,
                self._github,
                self._get_llm,
                self._settings,
                analysis_id,
                run_id,
            )
            self._background.add_task(run_inline, job)
            return
        from app.jobs.tasks import analyze_ci_run

        self._publish(analyze_ci_run, str(analysis_id), str(run_id))

    @staticmethod
    def _publish(task: object, *args: object) -> None:
        try:
            task.apply_async(args=args, retry=True, retry_policy=PUBLISH_RETRY)  # type: ignore[attr-defined]
        except (KombuError, RedisError, OSError) as exc:
            logger.error("Could not enqueue %s: %s", getattr(task, "name", task), exc)
            raise JobQueueUnavailable("The job queue is not reachable. Is Redis running?") from exc
