"""Background jobs act for one organization after they have claimed their work.

A worker's session starts in system mode (it has to read its own row before it knows whose work
it is). These tests check that each job then narrows its session to that row's organization,
so row-level security applies to the rest of the job as it does to a web request, and that the
job can still record its own success or failure afterwards.

The checks on the session's identity run on every database. The checks on what the database
shows need PostgreSQL as an unprivileged role (`TEST_DATABASE_URL`), like test_tenant_isolation.
"""

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import timedelta
from types import ModuleType
from typing import Any, cast

import pytest
from sqlalchemy import select, update
from sqlalchemy.engine import CursorResult
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session, sessionmaker

from app.api.v1 import webhooks as webhook_routes
from app.core.config import get_settings
from app.db.models import (
    CiAnalysis,
    Conversation,
    GithubInstallation,
    Organization,
    PullRequest,
    PullRequestReview,
    Repository,
    RepositoryIndex,
    Team,
    User,
    WorkflowRun,
)
from app.db.tenancy import act_for_org, set_org
from app.services import job_scope
from app.services.ci import pipeline as ci_pipeline
from app.services.github import sync as sync_service
from app.services.indexing import pipeline as index_pipeline
from app.services.review import pipeline as review_pipeline
from tests.test_tenant_isolation import COUNTED, Tenant, count, make_tenant, needs_rls

# ---------- one organization with a job of every kind waiting ----------


@dataclass
class Workspace:
    org_id: uuid.UUID
    installation_pk: uuid.UUID
    repo_id: uuid.UUID
    review_id: uuid.UUID
    analysis_id: uuid.UUID
    run_id: uuid.UUID  # the worker run that owns each queued job


def make_workspace(factory: sessionmaker[Session], n: int) -> Workspace:
    """An organization with a repository whose index, a review and a CI analysis are queued."""
    run_id = uuid.uuid4()
    with factory() as db:
        user = User(id=uuid.uuid4(), email=f"jobs{n}@example.com")
        db.add(user)
        db.flush()
        org = Organization(name=f"Jobs {n}", slug=f"jobs-{n}", created_by=user.id)
        db.add(org)
        db.flush()
        inst = GithubInstallation(
            org_id=org.id,
            installation_id=5000 + n,
            account_id=500 + n,
            account_login=f"jobs{n}",
            account_type="Organization",
        )
        db.add(inst)
        db.flush()
        repo = Repository(
            installation_id=inst.id,
            github_id=500 + n,
            full_name=f"jobs{n}/web",
            name="web",
            owner_login=f"jobs{n}",
            html_url="https://github.com/x/y",
        )
        db.add(repo)
        db.flush()
        pr = PullRequest(repo_id=repo.id, number=1, title="t", state="open", html_url="https://x")
        run = WorkflowRun(repo_id=repo.id, run_id=7)
        db.add_all([pr, run])
        db.flush()
        review = PullRequestReview(pr_id=pr.id, status="queued", run_id=run_id)
        analysis = CiAnalysis(workflow_run_id=run.id, status="queued", run_id=run_id)
        db.add_all(
            [review, analysis, RepositoryIndex(repo_id=repo.id, status="queued", run_id=run_id)]
        )
        db.commit()
        return Workspace(org.id, inst.id, repo.id, review.id, analysis.id, run_id)


@pytest.fixture
def workspaces(session_factory: sessionmaker[Session]) -> tuple[Workspace, Workspace]:
    return make_workspace(session_factory, 1), make_workspace(session_factory, 2)


# ---------- the helper ----------


@pytest.fixture
def tenants(session_factory: sessionmaker[Session], rls_enforced: bool) -> tuple[Tenant, Tenant]:
    """Two organizations; skips like tests/test_tenant_isolation.py when nothing is enforced."""
    if not rls_enforced:
        pytest.skip("the database user cannot create the unprivileged test role")
    return make_tenant(session_factory, 1), make_tenant(session_factory, 2)


def test_acting_for_an_organization_leaves_system_mode_for_that_session_only(
    session_factory: sessionmaker[Session],
) -> None:
    org_id = uuid.uuid4()
    with session_factory() as db:
        act_for_org(db, org_id)
        assert "system" not in db.info and db.info["org_id"] == str(org_id)
    with session_factory() as db:  # the factory, and so the next job, is untouched
        assert db.info.get("system") is True and "org_id" not in db.info


@needs_rls
def test_a_system_session_acting_for_an_organization_sees_only_its_rows(
    session_factory: sessionmaker[Session], tenants: tuple[Tenant, Tenant]
) -> None:
    a, _b = tenants
    with session_factory() as db:
        assert count(db, Conversation) == 2  # system mode: everything
        act_for_org(db, a.org_id)
        for model in COUNTED:
            assert count(db, model) == 1, f"{model.__tablename__} should show only org A's row"
        assert db.scalar(select(Conversation.id)) == a.conversation_id


@needs_rls
def test_after_acting_for_an_organization_another_ones_rows_cannot_be_written(
    session_factory: sessionmaker[Session], tenants: tuple[Tenant, Tenant]
) -> None:
    a, b = tenants
    with session_factory() as db:
        act_for_org(db, a.org_id)
        changed = cast(
            CursorResult[Any],
            db.execute(update(Team).where(Team.org_id == b.org_id).values(name="taken")),
        )
        assert changed.rowcount == 0
        db.add(Team(org_id=b.org_id, name="planted"))
        with pytest.raises(DBAPIError):
            db.flush()


@needs_rls
def test_acting_for_an_organization_survives_commit_and_rollback(
    session_factory: sessionmaker[Session], tenants: tuple[Tenant, Tenant]
) -> None:
    a, _b = tenants
    with session_factory() as db:
        act_for_org(db, a.org_id)
        db.commit()
        assert count(db, Conversation) == 1
        db.rollback()
        assert count(db, Conversation) == 1


@needs_rls
def test_there_is_no_way_back_to_every_organization(
    session_factory: sessionmaker[Session], tenants: tuple[Tenant, Tenant]
) -> None:
    a, b = tenants
    with session_factory() as db:
        act_for_org(db, a.org_id)
        set_org(db, b.org_id)  # moving to another organization never shows both
        assert db.scalars(select(Conversation.id)).all() == [b.conversation_id]


# ---------- whose work is it? ----------


def test_each_job_finds_the_organization_its_work_belongs_to(
    session_factory: sessionmaker[Session], workspaces: tuple[Workspace, Workspace]
) -> None:
    with session_factory() as db:
        for w in workspaces:
            assert job_scope.org_of_installation(db, w.installation_pk) == w.org_id
            assert job_scope.org_of_repository(db, w.repo_id) == w.org_id
            assert job_scope.org_of_review(db, w.review_id) == w.org_id
            assert job_scope.org_of_analysis(db, w.analysis_id) == w.org_id
        unknown = uuid.uuid4()
        assert job_scope.org_of_installation(db, unknown) is None
        assert job_scope.org_of_repository(db, unknown) is None
        assert job_scope.org_of_review(db, unknown) is None
        assert job_scope.org_of_analysis(db, unknown) is None


def test_work_that_is_no_longer_connected_leaves_the_session_as_it_was(
    session_factory: sessionmaker[Session],
) -> None:
    with session_factory() as db:
        job_scope.act_for(db, None)
        assert db.info.get("system") is True and "org_id" not in db.info


# ---------- each job, right after its claim ----------


@dataclass
class Job:
    name: str
    module: ModuleType
    body: str  # the function that does the work, given the claimed session
    failure: Callable[[], Exception]  # what the body raises for a permanent failure
    run: Callable[[sessionmaker[Session], Workspace], Any]
    status: Callable[[Session, Workspace], str | None]


NO = cast(Any, None)  # GitHub, the AI and settings are never reached: the body is replaced

JOBS = [
    Job(
        "ci analysis",
        ci_pipeline,
        "_analyze",
        lambda: ci_pipeline.CiFailed("planted failure"),
        lambda f, w: ci_pipeline.run_analysis(f, NO, NO, NO, w.analysis_id, w.run_id),
        lambda db, w: db.scalar(select(CiAnalysis.status).where(CiAnalysis.id == w.analysis_id)),
    ),
    Job(
        "review",
        review_pipeline,
        "_review",
        lambda: review_pipeline.ReviewFailed("planted failure"),
        lambda f, w: review_pipeline.run_review(f, NO, NO, NO, w.review_id, w.run_id),
        lambda db, w: db.scalar(
            select(PullRequestReview.status).where(PullRequestReview.id == w.review_id)
        ),
    ),
    Job(
        "indexing",
        index_pipeline,
        "_index",
        lambda: index_pipeline.IndexFailed("planted failure"),
        lambda f, w: index_pipeline.run_index(f, NO, NO, NO, w.repo_id, w.run_id),
        lambda db, w: db.scalar(
            select(RepositoryIndex.status).where(RepositoryIndex.repo_id == w.repo_id)
        ),
    ),
    Job(
        "github sync",
        sync_service,
        "_sync_installation",
        lambda: RuntimeError("planted failure"),
        lambda f, w: sync_service.run_sync(f, NO, w.installation_pk),
        lambda db, w: db.scalar(
            select(GithubInstallation.sync_status).where(GithubInstallation.id == w.installation_pk)
        ),
    ),
]


def what_the_job_sees(seen: dict[str, Any], fail: Exception | None = None) -> Callable[..., None]:
    """Stands in for a job's body: notes the session's identity and what it can read."""

    def body(db: Session, *_args: Any, **_kwargs: Any) -> None:
        seen["system"] = db.info.get("system")
        seen["org_id"] = db.info.get("org_id")
        seen["installations"] = set(db.scalars(select(GithubInstallation.org_id)))
        seen["repositories"] = set(db.scalars(select(Repository.id)))
        if fail is not None:
            raise fail

    return body


@pytest.mark.parametrize("job", JOBS, ids=lambda j: j.name)
def test_a_job_does_its_work_acting_for_the_organization_it_belongs_to(
    job: Job,
    monkeypatch: pytest.MonkeyPatch,
    session_factory: sessionmaker[Session],
    workspaces: tuple[Workspace, Workspace],
    rls_enforced: bool,
) -> None:
    a, b = workspaces
    seen: dict[str, Any] = {}
    monkeypatch.setattr(job.module, job.body, what_the_job_sees(seen))

    outcome = job.run(session_factory, a)

    assert outcome in ("ready", True)
    assert not seen["system"] and seen["org_id"] == str(a.org_id)
    if rls_enforced:  # and the database holds it to that
        assert seen["installations"] == {a.org_id}
        assert seen["repositories"] == {a.repo_id}
    with session_factory() as db:  # the other organization's job is still waiting, untouched
        assert job.status(db, b) in ("queued", "idle")


@pytest.mark.parametrize("job", JOBS, ids=lambda j: j.name)
def test_a_job_that_fails_after_narrowing_still_records_its_failure(
    job: Job,
    monkeypatch: pytest.MonkeyPatch,
    session_factory: sessionmaker[Session],
    workspaces: tuple[Workspace, Workspace],
) -> None:
    a, _b = workspaces
    seen: dict[str, Any] = {}
    monkeypatch.setattr(job.module, job.body, what_the_job_sees(seen, job.failure()))

    outcome = job.run(session_factory, a)

    assert outcome in ("failed", False)
    assert seen["org_id"] == str(a.org_id)
    with session_factory() as db:
        assert job.status(db, a) == "failed"


# ---------- where system mode stays, on purpose ----------


def test_a_webhook_still_works_out_the_organization_itself(
    monkeypatch: pytest.MonkeyPatch, session_factory: sessionmaker[Session]
) -> None:
    """A GitHub event names an installation, not an organization: the handler finds the
    installation's organization by looking across all of them, so it stays in system mode."""
    seen: dict[str, Any] = {}

    def process_event(db: Session, *_args: Any) -> str:
        seen["system"] = db.info.get("system")
        return "ignored"

    monkeypatch.setattr(webhook_routes, "process_event", process_event)
    outcome, _, _ = webhook_routes._apply(
        session_factory, get_settings(), str(uuid.uuid4()), "ping", {}, timedelta(days=1)
    )
    assert outcome == "ignored" and seen["system"] is True
