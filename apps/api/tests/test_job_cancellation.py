"""Cancelling background jobs: indexing a repository, reviewing a pull request, analyzing CI.

All three share one shape (a row with a status, an owning run id and a heartbeat), so they share
one set of tests. The rules being tested:

- a queued job can be cancelled, and a worker that picks the message up later does nothing;
- a running job is cancelled between steps, and what it was about to save is thrown away;
- nothing that happens after a cancel (a late failure, a late success) can change the status;
- cancelling twice is harmless, cancelling a finished job is a conflict;
- a cancelled job can be started again.
"""

import threading
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import select, update
from sqlalchemy.orm import Session, sessionmaker

import app.services.indexing.pipeline as index_pipeline
from app.core.config import Settings
from app.db.models import (
    CiAnalysis,
    PullRequestReview,
    RepositoryIndex,
    ReviewFinding,
)
from app.services.ci.pipeline import abort_analysis
from app.services.github.client import GitHubClient
from app.services.indexing.pipeline import abort_request, claim_index, request_index
from app.services.job_control import cancel_job, ensure_owned
from app.services.review.pipeline import abort_review
from tests.ci_helpers import CiEnv, analysis_json, make_ci_env
from tests.conftest import ON_POSTGRES, Person, World
from tests.github_helpers import FakeGitHub
from tests.index_helpers import IndexEnv, make_env
from tests.review_helpers import ReviewEnv, finding, make_review_env, review_json
from tests.test_audit_log import entries as audit_entries

API = "/api/v1"
PersonFactory = Callable[[str], Person]


# ---------- one adapter per kind of job, so every rule is tested for all three ----------


@dataclass
class Kind:
    name: str
    env: Any
    url: str  # route to cancel it; "{org}" and "{target}" are filled in by `route`
    action: str  # audit action
    queue: Callable[[], Any]  # reserve a job without running it
    finish: Callable[[], None]  # run one to completion
    cancel: Callable[[], str]  # cancel through the service, returns its outcome
    status: Callable[[], str | None]
    run_queued: Callable[[], str]  # what a worker does when it picks up the queued job
    model_calls: Callable[[], int]  # calls made to the AI provider
    cancel_during_work: Callable[[], None]  # arrange for a cancel in the middle of the next run
    run_new: Callable[[], str]  # reserve and run a job in one go, as a worker would
    nothing_saved: Callable[[], bool]  # no results written by a cancelled run
    late_failure: Callable[[], None]  # what the API does when it can't queue the job
    requeue: Callable[[], bool]  # a new job can be reserved after the cancel
    target_id: Callable[[], uuid.UUID]
    row_state: Callable[[], tuple[str, Any]]  # (status, run_id) as stored

    @property
    def client(self) -> TestClient:
        client: TestClient = self.env.client
        return client

    @property
    def world(self) -> World:
        world: World = self.env.world
        return world

    def route(self, org: object | None = None, target: object | None = None) -> str:
        return API + self.url.format(
            org=org or self.world.org_id, target=target or self.target_id()
        )

    def post(self, who: Person | None = None, **kw: object) -> Any:
        return self.client.post(self.route(**kw), headers=(who or self.world.owner).headers)


def _index_kind(e: IndexEnv, monkeypatch: pytest.MonkeyPatch) -> Kind:
    runs: dict[str, uuid.UUID] = {}

    def queue() -> uuid.UUID:
        runs["run"] = e.request()
        return runs["run"]

    def cancel() -> str:
        with e.factory() as db:
            outcome = cancel_job(db, RepositoryIndex, RepositoryIndex.repo_id, e.repo_id)
            db.commit()  # cancel_job leaves committing to the caller
            return outcome

    def status() -> str | None:
        with e.factory() as db:
            row = db.get(RepositoryIndex, e.repo_id)
            return row.status if row else None

    def cancel_during_work() -> None:
        original = e.embedder.embed

        def embed_then_cancel(texts: Any, *, task: Any, timeout: float) -> Any:
            result = original(texts, task=task, timeout=timeout)
            cancel()
            return result

        monkeypatch.setattr(e.embedder, "embed", embed_then_cancel)

    def row_state() -> tuple[str, Any]:
        with e.factory() as db:
            r = db.execute(
                select(RepositoryIndex.status, RepositoryIndex.run_id).where(
                    RepositoryIndex.repo_id == e.repo_id
                )
            ).one()
            return r.status, r.run_id

    def late_failure() -> None:
        with e.factory() as db:
            abort_request(db, e.repo_id, runs["run"], "The job queue is not reachable.")

    def requeue() -> bool:
        with e.factory() as db:
            return request_index(db, e.repo_id, None) is not None

    return Kind(
        name="index",
        env=e,
        url="/orgs/{org}/repos/{target}/index/cancel",
        action="repository.index_cancelled",
        queue=queue,
        finish=lambda: (queue(), e.run(runs["run"]), None)[2],
        cancel=cancel,
        status=status,
        run_queued=lambda: e.run(runs["run"]),
        model_calls=lambda: e.embedder.calls,
        cancel_during_work=cancel_during_work,
        run_new=lambda: e.run(),
        nothing_saved=lambda: e.chunks() == [],
        late_failure=late_failure,
        requeue=requeue,
        target_id=lambda: e.repo_id,
        row_state=row_state,
    )


def _review_kind(e: ReviewEnv, monkeypatch: pytest.MonkeyPatch) -> Kind:
    held: dict[str, Any] = {}
    e.script(review_json([finding(start=11, end=12)]))

    def queue() -> Any:
        held["review"] = e.request().review
        return held["review"]

    def review_id() -> uuid.UUID:
        return held["review"].id if "review" in held else e.review().id

    def cancel() -> str:
        with e.factory() as db:
            outcome = cancel_job(db, PullRequestReview, PullRequestReview.id, review_id())
            db.commit()  # cancel_job leaves committing to the caller
            return outcome

    def status() -> str | None:
        try:
            return e.review().status
        except Exception:  # no review yet
            return None

    def cancel_during_work() -> None:
        original = e.generation.generate

        def generate_then_cancel(request: Any, *, timeout: float) -> Any:
            result = original(request, timeout=timeout)
            cancel()
            return result

        monkeypatch.setattr(e.generation, "generate", generate_then_cancel)

    def nothing_saved() -> bool:
        with e.factory() as db:
            findings = db.scalars(select(ReviewFinding)).all()
        return findings == [] and e.review().summary is None

    def row_state() -> tuple[str, Any]:
        with e.factory() as db:
            r = db.execute(
                select(PullRequestReview.status, PullRequestReview.run_id).where(
                    PullRequestReview.id == review_id()
                )
            ).one()
            return r.status, r.run_id

    def late_failure() -> None:
        with e.factory() as db:
            abort_review(db, held["review"].id, held["review"].run_id, "queue down")

    def requeue() -> bool:
        return bool(e.request().outcome == "created")

    return Kind(
        name="review",
        env=e,
        url="/orgs/{org}/pull-requests/{target}/review/cancel",
        action="review.cancelled",
        queue=queue,
        finish=lambda: (queue(), e.run(held["review"]), None)[2],
        cancel=cancel,
        status=status,
        run_queued=lambda: e.run(held["review"]),
        model_calls=lambda: len(e.generation.requests),
        cancel_during_work=cancel_during_work,
        run_new=lambda: e.run(),
        nothing_saved=nothing_saved,
        late_failure=late_failure,
        requeue=requeue,
        target_id=lambda: e.prs[1],
        row_state=row_state,
    )


def _ci_kind(e: CiEnv, monkeypatch: pytest.MonkeyPatch) -> Kind:
    held: dict[str, Any] = {}
    e.script(analysis_json())

    def queue() -> Any:
        held["analysis"] = e.request().analysis
        return held["analysis"]

    def analysis_id() -> uuid.UUID:
        return held["analysis"].id if "analysis" in held else e.analysis().id

    def cancel() -> str:
        with e.factory() as db:
            outcome = cancel_job(db, CiAnalysis, CiAnalysis.id, analysis_id())
            db.commit()  # cancel_job leaves committing to the caller
            return outcome

    def status() -> str | None:
        try:
            return e.analysis().status
        except Exception:  # no analysis yet
            return None

    def cancel_during_work() -> None:
        original = e.generation.generate

        def generate_then_cancel(request: Any, *, timeout: float) -> Any:
            result = original(request, timeout=timeout)
            cancel()
            return result

        monkeypatch.setattr(e.generation, "generate", generate_then_cancel)

    def row_state() -> tuple[str, Any]:
        with e.factory() as db:
            r = db.execute(
                select(CiAnalysis.status, CiAnalysis.run_id).where(CiAnalysis.id == analysis_id())
            ).one()
            return r.status, r.run_id

    def late_failure() -> None:
        with e.factory() as db:
            abort_analysis(db, held["analysis"].id, held["analysis"].run_id, "queue down")

    def requeue() -> bool:
        return bool(e.request().outcome == "created")

    from tests.ci_helpers import FAILED_RUN

    return Kind(
        name="ci",
        env=e,
        url="/orgs/{org}/ci-runs/{target}/analysis/cancel",
        action="ci_analysis.cancelled",
        queue=queue,
        finish=lambda: (queue(), e.run(held["analysis"]), None)[2],
        cancel=cancel,
        status=status,
        run_queued=lambda: e.run(held["analysis"]),
        model_calls=lambda: len(e.generation.requests),
        cancel_during_work=cancel_during_work,
        run_new=lambda: e.run(),
        nothing_saved=lambda: e.analysis().summary is None,
        late_failure=late_failure,
        requeue=requeue,
        target_id=lambda: e.runs[FAILED_RUN],
        row_state=row_state,
    )


@pytest.fixture(params=["index", "review", "ci"])
def kind(
    request: pytest.FixtureRequest,
    client: TestClient,
    world: World,
    fake_github: FakeGitHub,
    gh_client: GitHubClient,
    session_factory: sessionmaker[Session],
    gh_settings: Settings,
    monkeypatch: pytest.MonkeyPatch,
) -> Kind:
    if request.param == "index":
        configured = gh_settings.model_copy(
            update={"gemini_api_key": SecretStr("k"), "gemini_embedding_model": "fake-embed-v1"}
        )
        index_env = make_env(client, world, fake_github, gh_client, session_factory, configured)
        return _index_kind(index_env, monkeypatch)
    if request.param == "review":
        review_env = make_review_env(client, world, fake_github, gh_client, session_factory, gh_settings)
        return _review_kind(review_env, monkeypatch)
    ci_env = make_ci_env(client, world, fake_github, gh_client, session_factory, gh_settings)
    return _ci_kind(ci_env, monkeypatch)


def add_member(k: Kind, person: PersonFactory, role: str) -> Person:
    who = person(f"{role}@example.com")
    res = k.client.post(
        f"{API}/orgs/{k.world.org_id}/members",
        json={"email": who.email, "role": role},
        headers=k.world.owner.headers,
    )
    assert res.status_code in (200, 201), res.text
    return who


# ---------- the service: what a cancel does to a job ----------


def test_cancelling_a_queued_job_marks_it_cancelled(kind: Kind) -> None:
    kind.queue()
    assert kind.cancel() == "cancelled"
    assert kind.status() == "cancelled"


def test_a_worker_that_picks_up_a_cancelled_job_later_does_nothing(kind: Kind) -> None:
    kind.queue()
    kind.cancel()
    assert kind.run_queued() == "skipped"
    assert kind.model_calls() == 0  # no tokens were spent
    assert kind.status() == "cancelled"


def test_cancelling_during_a_run_stops_it_and_saves_nothing(kind: Kind) -> None:
    kind.cancel_during_work()
    assert kind.run_new() == "cancelled"
    assert kind.status() == "cancelled"  # not "ready", not "failed"
    assert kind.nothing_saved()


def test_a_late_failure_cannot_overwrite_a_cancel(kind: Kind) -> None:
    kind.queue()
    kind.cancel()
    kind.late_failure()  # for example: the API could not reach Redis a moment too late
    assert kind.status() == "cancelled"


def test_a_late_failure_cannot_overwrite_a_finished_job(kind: Kind) -> None:
    kind.finish()  # the worker finished and saved its result
    kind.late_failure()  # a duplicate or slow caller then reports a failure for the same run
    assert kind.status() == "ready"


def test_cancelling_releases_ownership_so_no_worker_can_act_on_the_job(kind: Kind) -> None:
    kind.queue()
    kind.cancel()
    status, run_id = kind.row_state()
    assert status == "cancelled" and run_id is None


@pytest.mark.parametrize("kind", ["index"], indirect=True)
def test_a_cancel_arriving_after_the_last_batch_but_before_the_save_still_wins(
    kind: Kind, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The earlier checks see nothing here: every batch was saved before the cancel. Only the
    locked check right before the result is written can stop the job from ending as ready."""
    original = index_pipeline._remove_paths

    def cancel_then_remove(db: Session, repo_id: uuid.UUID, paths: set[str]) -> None:
        kind.cancel()
        original(db, repo_id, paths)

    monkeypatch.setattr(index_pipeline, "_remove_paths", cancel_then_remove)
    assert kind.run_new() == "cancelled"
    assert kind.status() == "cancelled"


@pytest.mark.skipif(not ON_POSTGRES, reason="needs real row locks (PostgreSQL)")
@pytest.mark.parametrize("kind", ["index"], indirect=True)
def test_a_cancel_waits_for_a_save_in_progress_and_then_finds_the_job_finished(kind: Kind) -> None:
    """The worker has checked "still mine" with the row locked and is about to save. A cancel
    arriving now must wait, then see a finished job, never overwrite a half-saved result."""
    e = kind.env
    run_id = kind.queue()
    with e.factory() as db:
        assert claim_index(db, e.repo_id, run_id)  # the worker is running it
    worker = e.factory()
    try:
        ensure_owned(
            worker, RepositoryIndex, RepositoryIndex.repo_id, e.repo_id, run_id, lock=True
        )  # row locked until the worker commits
        outcome: list[str] = []
        canceller = threading.Thread(target=lambda: outcome.append(kind.cancel()))
        canceller.start()
        canceller.join(timeout=1.5)
        assert canceller.is_alive()  # blocked behind the worker's lock
        worker.execute(
            update(RepositoryIndex).where(RepositoryIndex.repo_id == e.repo_id).values(status="ready")
        )
        worker.commit()  # the save
        canceller.join(timeout=15)
        assert outcome == ["finished"]
        assert kind.status() == "ready"
    finally:
        worker.close()


def test_cancelling_twice_is_harmless(kind: Kind) -> None:
    kind.queue()
    assert kind.cancel() == "cancelled"
    assert kind.cancel() == "already_cancelled"
    assert kind.status() == "cancelled"


def test_a_finished_job_cannot_be_cancelled(kind: Kind) -> None:
    kind.finish()
    assert kind.status() == "ready"
    assert kind.cancel() == "finished"
    assert kind.status() == "ready"  # untouched


def test_a_cancelled_job_can_be_started_again(kind: Kind) -> None:
    kind.queue()
    kind.cancel()
    assert kind.requeue() is True


# ---------- the route ----------


def test_a_member_can_cancel_a_queued_job_and_it_is_audited(kind: Kind) -> None:
    kind.queue()
    res = kind.post()
    assert res.status_code == 200, res.text
    assert res.json()["status"] == "cancelled"
    assert kind.status() == "cancelled"

    log = audit_entries(kind.client, kind.world.owner, kind.world.org_id)
    cancelled = [e for e in log if e["action"] == kind.action]
    assert len(cancelled) == 1


def test_a_cancel_whose_audit_entry_cannot_be_written_does_not_happen(
    kind: Kind, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The cancel and its audit entry are one transaction: no cancel goes unrecorded."""
    import app.api.v1.ci as ci_routes
    import app.api.v1.indexing as index_routes
    import app.api.v1.reviews as review_routes

    def broken_audit(*_args: object, **_kw: object) -> None:
        raise RuntimeError("the audit log is unavailable")

    for module in (ci_routes, index_routes, review_routes):
        monkeypatch.setattr(module, "record_audit", broken_audit)
    kind.queue()
    assert kind.post().status_code == 500
    assert kind.status() == "queued"


def test_cancelling_again_over_http_is_ok_and_audited_once(kind: Kind) -> None:
    kind.queue()
    assert kind.post().status_code == 200
    again = kind.post()
    assert again.status_code == 200 and again.json()["status"] == "cancelled"
    log = audit_entries(kind.client, kind.world.owner, kind.world.org_id)
    assert len([e for e in log if e["action"] == kind.action]) == 1


def test_a_finished_job_is_a_conflict(kind: Kind) -> None:
    kind.finish()
    res = kind.post()
    assert res.status_code == 409, res.text
    assert "nothing to cancel" in res.json()["detail"].lower()
    assert kind.status() == "ready"


def test_nothing_to_cancel_when_no_job_was_ever_started(kind: Kind) -> None:
    res = kind.post()
    assert res.status_code == 409, res.text


def test_an_unknown_target_is_404(kind: Kind) -> None:
    assert kind.post(target=uuid.uuid4()).status_code == 404


def test_viewers_cannot_cancel_and_the_job_keeps_going(kind: Kind, person: PersonFactory) -> None:
    kind.queue()
    viewer = add_member(kind, person, "viewer")
    assert kind.post(viewer).status_code == 403
    assert kind.status() == "queued"


def test_members_can_cancel(kind: Kind, person: PersonFactory) -> None:
    kind.queue()
    member = add_member(kind, person, "member")
    assert kind.post(member).status_code == 200


def test_outsiders_and_other_organizations_cannot_cancel(
    kind: Kind, person: PersonFactory
) -> None:
    kind.queue()
    mallory = person("mallory@example.com")
    assert kind.post(mallory).status_code == 404

    # Mallory's own organization must not reach into someone else's job either.
    own = kind.client.post(
        f"{API}/orgs", json={"name": "Evil Corp"}, headers=mallory.headers
    ).json()
    assert kind.post(mallory, org=own["id"]).status_code == 404
    assert kind.status() == "queued"  # still waiting, untouched


def test_cancelling_requires_authentication(kind: Kind) -> None:
    kind.queue()
    res = kind.client.post(kind.route())
    assert res.status_code == 401
    assert kind.status() == "queued"


def test_a_refused_cancel_is_not_audited(kind: Kind, person: PersonFactory) -> None:
    kind.queue()
    viewer = add_member(kind, person, "viewer")
    assert kind.post(viewer).status_code == 403
    log = audit_entries(kind.client, kind.world.owner, kind.world.org_id)
    assert [e for e in log if e["action"] == kind.action] == []
