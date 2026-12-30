"""Without a worker (JOB_BACKEND=inline) a job is tried again too, by the API itself."""

import asyncio
import threading
import uuid
from collections.abc import Callable, Iterator

import pytest
from fastapi import BackgroundTasks
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.db.models import PullRequestReview
from app.jobs import dispatch
from app.jobs.dispatch import Jobs
from app.services.github.client import GitHubClient
from app.services.llm.errors import LLMAuthError, LLMRateLimited
from app.services.review.pipeline import TransientReviewError
from tests.conftest import World
from tests.github_helpers import FakeGitHub
from tests.review_helpers import ReviewEnv, make_review_env, review_json


@pytest.fixture
def env(
    client: TestClient,
    world: World,
    fake_github: FakeGitHub,
    gh_client: GitHubClient,
    session_factory: sessionmaker[Session],
    gh_settings: Settings,
) -> ReviewEnv:
    return make_review_env(client, world, fake_github, gh_client, session_factory, gh_settings)


@pytest.fixture
def waits(monkeypatch: pytest.MonkeyPatch) -> Iterator[list[float]]:
    asked: list[float] = []

    async def no_wait(seconds: float) -> None:
        asked.append(seconds)

    monkeypatch.setattr(dispatch, "_wait", no_wait)
    yield asked
    assert dispatch._retrying == set()  # nothing is left behind


def jobs_for(env: ReviewEnv) -> tuple[Jobs, BackgroundTasks]:
    background = BackgroundTasks()
    return Jobs(
        backend="inline",
        background=background,
        factory=env.factory,
        github=env.github,
        get_llm=lambda *_: env.llm,
        settings=env.settings,
    ), background


async def finish(background: BackgroundTasks) -> None:
    await background()
    while dispatch._retrying:
        await asyncio.gather(*dispatch._retrying)


def start(env: ReviewEnv) -> tuple[PullRequestReview, BackgroundTasks]:
    review = env.request().review
    assert review.run_id is not None
    jobs, background = jobs_for(env)
    jobs.review_pull_request(review.id, review.run_id)
    return review, background


def test_a_review_recovers_by_itself_once_the_provider_does(
    env: ReviewEnv, waits: list[float]
) -> None:
    busy = LLMRateLimited("slow", retry_after=45)
    env.script(busy, busy, review_json())
    _, background = start(env)
    asyncio.run(finish(background))
    assert env.review().status == "ready"
    assert waits == [60, 120]


def test_after_the_last_try_it_fails_with_a_way_forward(env: ReviewEnv, waits: list[float]) -> None:
    env.generation.script = [LLMRateLimited("slow", retry_after=45)] * 20
    _, background = start(env)
    asyncio.run(finish(background))
    review = env.review()
    assert review.status == "failed" and "Click Review to try again" in (review.error or "")
    assert waits == [60, 120, 240]


def test_a_problem_that_waiting_cannot_fix_is_not_tried_again(
    env: ReviewEnv, waits: list[float]
) -> None:
    env.generation.script = [LLMAuthError("bad key")]
    _, background = start(env)
    asyncio.run(finish(background))
    assert env.review().status == "failed" and waits == []


def test_a_review_cancelled_while_it_waits_stays_cancelled(
    env: ReviewEnv, waits: list[float], monkeypatch: pytest.MonkeyPatch
) -> None:
    env.generation.script = [LLMRateLimited("slow", retry_after=45)] * 20
    review, background = start(env)

    async def cancel_meanwhile(_: float) -> None:
        with env.factory() as db:
            row = db.get(PullRequestReview, review.id)
            assert row is not None and row.status == "queued"
            assert "Retrying automatically" in (row.error or "")
            row.status = "cancelled"
            db.commit()

    monkeypatch.setattr(dispatch, "_wait", cancel_meanwhile)
    asyncio.run(finish(background))
    assert env.review().status == "cancelled" and len(env.generation.requests) == 1


def failing_job(calls: list[tuple[bool, str]]) -> Callable[..., str]:
    def job(*, final_attempt: bool) -> str:
        calls.append((final_attempt, threading.current_thread().name))
        if final_attempt:
            return "failed"
        raise TransientReviewError("busy")

    return job


def test_the_first_try_answers_the_request_and_waiting_holds_up_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The request ends after the first try. A waiting job then keeps no thread, and stopping the
    server doesn't wait for it."""
    calls: list[tuple[bool, str]] = []

    async def scenario() -> None:
        await asyncio.wait_for(dispatch.run_inline(failing_job(calls)), timeout=5)
        assert len(calls) == 1 and len(dispatch._retrying) == 1  # still a minute to wait
        main = threading.current_thread().name
        assert calls[0] != (False, main)  # the work itself ran beside the event loop

    asyncio.run(scenario())  # returns at once: the waiting job is dropped with the loop
    assert len(calls) == 1 and dispatch._retrying == set()


def test_only_the_last_try_is_final(waits: list[float]) -> None:
    calls: list[tuple[bool, str]] = []

    async def scenario() -> None:
        await dispatch.run_inline(failing_job(calls))
        while dispatch._retrying:
            await asyncio.gather(*dispatch._retrying)

    asyncio.run(scenario())
    assert [final for final, _ in calls] == [False, False, False, True]


def test_indexing_and_ci_go_through_it_too(env: ReviewEnv, monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[str] = []

    async def record(job: Callable[..., str]) -> None:
        seen.append(job.func.__name__)  # type: ignore[attr-defined]

    monkeypatch.setattr(dispatch, "run_inline", record)
    jobs, background = jobs_for(env)
    jobs.index_repository(uuid.uuid4(), uuid.uuid4())
    jobs.review_pull_request(uuid.uuid4(), uuid.uuid4())
    jobs.analyze_ci_run(uuid.uuid4(), uuid.uuid4())
    asyncio.run(background())
    assert seen == ["run_index", "run_review", "run_analysis"]
