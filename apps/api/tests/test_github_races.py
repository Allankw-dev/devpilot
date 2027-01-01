"""GitHub's events and our own sync can bring the same new row at the same moment.

GitHub sends "requested" and "in_progress" for a CI run almost together, and a repository that is being
synced keeps getting events. Each must be recorded, none may fail on the other's row."""

from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as StillWaiting
from typing import Any

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session, sessionmaker

from app.db.models import Commit, GithubInstallation, Issue, PullRequest, Repository, WorkflowRun
from app.services.github import sync
from app.services.github.webhooks import process_event
from tests.conftest import ON_POSTGRES, World
from tests.github_helpers import INSTALLATION_ID, FakeGitHub, connect, make_issue, make_pr, make_run

NEW = 4242  # a number, or the id of a run, that nothing has stored yet
SHA = "d" * 40
EARLY, LATE = "2026-11-03T12:00:00Z", "2026-11-03T12:05:00Z"
real_database = pytest.mark.skipif(
    not ON_POSTGRES, reason="needs real concurrent connections (PostgreSQL)"
)

Factory = sessionmaker[Session]


@pytest.fixture
def repo_id(client: Any, world: World, fake_github: FakeGitHub, session_factory: Factory) -> Any:
    assert connect(client, fake_github, world.owner.headers, world.org_id).status_code == 200
    with session_factory() as db:
        return db.scalar(select(Repository.id).where(Repository.full_name == "octo-org/api"))


def event_for(db: Session, repo_id: Any, kind: str, body: dict[str, Any]) -> str:
    repo = db.get(Repository, repo_id)
    assert repo is not None
    about = {"id": repo.github_id, "full_name": repo.full_name}
    return process_event(
        db, kind, {"installation": {"id": INSTALLATION_ID}, "repository": about, **body}, print
    )


PUSH = {
    "ref": "refs/heads/main",
    "commits": [{"id": SHA, "message": "Fix it", "timestamp": EARLY, "author": {"name": "Ada"}}],
}
LISTED = {
    "sha": SHA,
    "message": "Fix it",
    "author_login": None,
    "author_name": "Ada",
    "at": None,
    "url": None,
}
# What an event brings, what a sync finds, and how the rows are counted.
CASES: dict[str, tuple[dict[str, Any], Callable[[Session, Any], object], Any]] = {
    "workflow_run": (
        {"workflow_run": make_run(NEW)},
        lambda db, repo: sync.upsert_workflow_runs(db, repo, [make_run(NEW)]),
        select(func.count()).select_from(WorkflowRun).where(WorkflowRun.run_id == NEW),
    ),
    "issues": (
        {"issue": make_issue(NEW)},
        lambda db, repo: sync.upsert_issues(db, repo, [make_issue(NEW)]),
        select(func.count()).select_from(Issue).where(Issue.number == NEW),
    ),
    "push": (
        PUSH,
        lambda db, repo: sync.upsert_commits(db, repo, [LISTED]),
        select(func.count()).select_from(Commit).where(Commit.sha == SHA),
    ),
    "pull_request": (
        {"pull_request": make_pr(NEW)},
        lambda db, repo: sync.upsert_pull_requests(db, repo, [make_pr(NEW)]),
        select(func.count()).select_from(PullRequest).where(PullRequest.number == NEW),
    ),
}


def while_the_first_is_open(
    factory: Factory, first: Callable[[Session], object], second: Callable[[Session], object]
) -> None:
    """`second` starts after `first` has written and before it commits: it waits, then succeeds."""

    def run_second() -> None:
        with factory() as db:
            second(db)
            db.commit()

    with factory() as db, ThreadPoolExecutor(max_workers=1) as pool:
        first(db)
        db.flush()
        waiting = pool.submit(run_second)
        with pytest.raises(StillWaiting):
            waiting.result(timeout=1)
        db.commit()
        waiting.result(timeout=10)


@real_database
@pytest.mark.parametrize("kind", CASES)
def test_two_events_for_the_same_new_row_are_both_recorded(
    kind: str, repo_id: Any, session_factory: Factory
) -> None:
    body, _, count = CASES[kind]
    while_the_first_is_open(
        session_factory,
        lambda db: event_for(db, repo_id, kind, body),
        lambda db: event_for(db, repo_id, kind, body),
    )
    with session_factory() as db:
        assert db.scalar(count) == 1


@real_database
@pytest.mark.parametrize("sync_first", [True, False], ids=["sync first", "event first"])
@pytest.mark.parametrize("kind", CASES)
def test_an_event_and_a_sync_that_find_the_same_new_row_both_succeed(
    kind: str, sync_first: bool, repo_id: Any, session_factory: Factory
) -> None:
    body, listed, count = CASES[kind]
    steps: list[Callable[[Session], object]] = [
        lambda db: listed(db, repo_id),
        lambda db: event_for(db, repo_id, kind, body),
    ]
    first, second = steps if sync_first else reversed(steps)
    while_the_first_is_open(session_factory, first, second)
    with session_factory() as db:
        assert db.scalar(count) == 1


def run_state(db: Session) -> tuple[str | None, str | None]:
    run = db.scalars(select(WorkflowRun).where(WorkflowRun.run_id == NEW)).one()
    return run.status, run.conclusion


def started(at: str) -> dict[str, Any]:
    return {
        "workflow_run": {**make_run(NEW, status="in_progress", conclusion=None), "updated_at": at}
    }


def finished(at: str) -> dict[str, Any]:
    return {"workflow_run": {**make_run(NEW, conclusion="failure"), "updated_at": at}}


@pytest.mark.parametrize("at", [EARLY, LATE], ids=["older", "in the same second"])
def test_a_late_event_does_not_make_a_finished_run_look_unfinished(
    at: str, repo_id: Any, session_factory: Factory
) -> None:
    with session_factory() as db:
        event_for(db, repo_id, "workflow_run", finished(LATE))
        event_for(db, repo_id, "workflow_run", started(at))
        db.commit()
        assert run_state(db) == ("completed", "failure")


def test_a_run_that_is_started_again_is_running_again(
    repo_id: Any, session_factory: Factory
) -> None:
    with session_factory() as db:
        event_for(db, repo_id, "workflow_run", finished(EARLY))
        event_for(db, repo_id, "workflow_run", started(LATE))
        db.commit()
        assert run_state(db) == ("in_progress", None)


def test_a_late_event_does_not_open_a_closed_issue(repo_id: Any, session_factory: Factory) -> None:
    def issue(state: str, at: str) -> dict[str, Any]:
        return {"issue": {**make_issue(NEW, state), "updated_at": at}}

    with session_factory() as db:
        event_for(db, repo_id, "issues", issue("closed", LATE))
        event_for(db, repo_id, "issues", issue("open", EARLY))
        db.commit()
        assert db.scalar(select(Issue.state).where(Issue.number == NEW)) == "closed"


def test_an_account_disconnected_while_it_is_synced_is_no_crash(
    repo_id: Any, session_factory: Factory, gh_client: Any, caplog: Any, monkeypatch: Any
) -> None:
    with session_factory() as db:
        installation = db.scalars(select(GithubInstallation)).one()

    def disconnect_first(db: Session, *_: Any) -> None:
        with session_factory() as other:
            other.delete(other.get_one(GithubInstallation, installation.id))
            other.commit()
        sync.upsert_issues(db, repo_id, [make_issue(NEW)])

    monkeypatch.setattr(sync, "sync_repository", disconnect_first)
    assert sync.run_sync(session_factory, gh_client, installation.id) is False
    assert [r.levelname for r in caplog.records if r.levelname == "ERROR"] == []
