"""Task history: every plan or draft that ran, listed at `GET /orgs/{org_id}/tasks`.

The rows say what ran, on what, by whom, when and how it went, and never hold the plan or draft.
"""

from collections.abc import Callable
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.db.models import AiTask
from app.services import tasks as tasks_module
from app.services.github.client import GitHubClient
from app.services.llm.errors import LLMAuthError
from tests import test_doc_drafts as docs
from tests import test_issue_plan as plans
from tests import test_test_drafts as testdrafts
from tests.ask_helpers import make_ask_env
from tests.conftest import Person, World
from tests.github_helpers import FakeGitHub

API = "/api/v1"
PersonFactory = Callable[[str], Person]


class Env:
    """One indexed repository where docs drafts, test drafts and issue plans can all run."""

    def __init__(
        self, client: TestClient, world: World, factory: sessionmaker[Session], **parts: Any
    ):
        self.client = client
        self.world = world
        self.factory = factory
        self.doc: docs.DocEnv = parts["doc"]
        self.test: testdrafts.DraftEnv = parts["test"]
        self.plan: plans.PlanEnv = parts["plan"]

    def tasks(self, who: Person | None = None, org: Any = None, **params: Any) -> Any:
        return self.client.get(
            f"{API}/orgs/{org or self.world.org_id}/tasks",
            params=params,
            headers=(who or self.world.owner).headers,
        )

    def rows(self) -> list[AiTask]:
        with self.factory() as db:
            return list(db.scalars(select(AiTask).order_by(AiTask.created_at)))

    def add_member(self, person: Person, role: str) -> None:
        res = self.client.post(
            f"{API}/orgs/{self.world.org_id}/members",
            json={"email": person.email, "role": role},
            headers=self.world.owner.headers,
        )
        assert res.status_code in (200, 201), res.text


@pytest.fixture
def make(
    client: TestClient,
    world: World,
    fake_github: FakeGitHub,
    gh_client: GitHubClient,
    session_factory: sessionmaker[Session],
    gh_settings: Settings,
) -> Callable[..., Env]:
    def build(**overrides: Any) -> Env:
        files = {**dict(docs.FILES), **dict(testdrafts.FILES)}
        ask = make_ask_env(
            client,
            world,
            fake_github,
            gh_client,
            session_factory,
            gh_settings,
            files=files,
            **overrides,
        )
        plan = plans.PlanEnv(ask, fake_github, session_factory)
        plan.set_issue(10, title="Login should retry", body="Retry twice before failing.")
        return Env(
            client,
            world,
            session_factory,
            doc=docs.DocEnv(ask, fake_github, session_factory),
            test=testdrafts.DraftEnv(ask, fake_github, session_factory),
            plan=plan,
        )

    return build


@pytest.fixture
def env(make: Callable[..., Env]) -> Env:
    return make()


# ---------- what is recorded ----------


def test_a_finished_docs_draft_is_recorded_without_its_text(env: Env) -> None:
    overview = "Billing helpers that charge cards [1]."
    env.doc.ask.script(docs.docs_json(overview=overview))
    assert env.doc.draft().status_code == 200

    (row,) = env.rows()
    assert (row.kind, row.status, row.path, row.repository) == (
        "doc_draft",
        "done",
        "billing/charge.py",
        docs.REPO,
    )
    assert row.repository_id is not None and str(row.repository_id) == str(env.doc.ask.repo_id)
    assert row.items == 1 and row.confidence == "high" and row.error is None
    assert row.model and row.input_tokens > 0 and row.duration_ms >= 0
    # The draft itself is never stored: no column holds its text.
    values = " ".join(str(getattr(row, c.name)) for c in AiTask.__table__.columns)
    assert "charge cards" not in values and "Charge the card" not in values


def test_a_finished_test_draft_and_issue_plan_are_recorded(env: Env) -> None:
    env.test.ask.script(testdrafts.draft_json())
    assert env.test.draft().status_code == 200
    issue_id = env.plan.issue_id()
    env.plan.ask.script(plans.plan_json())
    assert env.plan.plan(issue_id).status_code == 200

    draft, plan = env.rows()
    assert (draft.kind, draft.status, draft.path) == ("test_draft", "done", "billing/charge.py")
    assert draft.items is not None and draft.items >= 1
    assert (plan.kind, plan.status, plan.issue_number, plan.path) == (
        "issue_plan",
        "done",
        10,
        None,
    )
    assert plan.issue_id == issue_id and plan.items == 1


def test_a_task_that_fails_after_starting_is_recorded_with_the_apis_message(env: Env) -> None:
    env.doc.ask.script(LLMAuthError("key AIzaSECRET rejected"))
    res = env.doc.draft()
    assert res.status_code == 502

    (row,) = env.rows()
    assert row.status == "failed" and row.error == res.json()["detail"]
    assert "AIzaSECRET" not in (row.error or "")
    assert row.model is None and row.input_tokens == 0 and row.items is None


def test_a_file_github_no_longer_has_is_a_failed_task(env: Env) -> None:
    res = env.doc.draft(path="billing/gone.py")
    assert res.status_code == 404
    (row,) = env.rows()
    assert row.status == "failed" and row.path == "billing/gone.py"
    assert row.error == res.json()["detail"]


def test_refusals_before_a_task_starts_are_not_recorded(
    make: Callable[..., Env], person: PersonFactory
) -> None:
    env = make(doc_draft_rate_limit_per_minute=1)
    env.doc.ask.script(docs.docs_json(), docs.docs_json())
    assert env.doc.draft().status_code == 200
    assert env.doc.draft().status_code == 429  # rate limited: no slot taken
    assert env.doc.draft(path="README.md").status_code == 422  # not code
    assert env.doc.draft(path=".env").status_code == 422  # a credential file
    viewer = person("viewer@example.com")
    env.add_member(viewer, "viewer")
    assert env.doc.draft(who=viewer).status_code == 403
    assert len(env.rows()) == 1


def test_a_history_row_that_cannot_be_saved_never_breaks_the_draft(
    env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken(*args: Any, **kwargs: Any) -> AiTask:
        raise RuntimeError("database is down")

    monkeypatch.setattr(tasks_module, "AiTask", broken)
    env.doc.ask.script(docs.docs_json())
    assert env.doc.draft().status_code == 200
    assert env.rows() == []


# ---------- the list ----------


def test_the_history_lists_newest_first_with_who_and_the_issue_title(env: Env) -> None:
    env.doc.ask.script(docs.docs_json())
    assert env.doc.draft().status_code == 200
    env.plan.ask.script(plans.plan_json())
    assert env.plan.plan().status_code == 200

    res = env.tasks()
    assert res.status_code == 200
    body = res.json()
    assert [t["kind"] for t in body["items"]] == ["issue_plan", "doc_draft"]
    plan = body["items"][0]
    assert plan["issue_number"] == 10 and plan["issue_title"] == "Issue 10"
    assert plan["user_email"] == env.world.owner.email and plan["status"] == "done"
    assert body["next_before"] is None


def test_the_history_pages_and_filters(env: Env, person: PersonFactory) -> None:
    member = person("member@example.com")
    env.add_member(member, "member")
    env.doc.ask.script(docs.docs_json(), docs.docs_json(), LLMAuthError("nope"))
    assert env.doc.draft().status_code == 200
    assert env.doc.draft(who=member).status_code == 200
    assert env.doc.draft().status_code == 502
    env.test.ask.script(testdrafts.draft_json())
    assert env.test.draft().status_code == 200

    first = env.tasks(limit=2).json()
    assert len(first["items"]) == 2 and first["next_before"]
    rest = env.tasks(limit=2, before=first["next_before"]).json()
    assert len(rest["items"]) == 2 and rest["next_before"] is None
    ids = [t["id"] for t in first["items"] + rest["items"]]
    assert len(set(ids)) == 4

    assert len(env.tasks(kind="doc_draft").json()["items"]) == 3
    assert len(env.tasks(failed=True).json()["items"]) == 1
    mine = env.tasks(who=member, mine=True).json()["items"]
    assert [t["user_email"] for t in mine] == [member.email]
    repo = env.doc.ask.repo_id
    assert len(env.tasks(repository_id=str(repo)).json()["items"]) == 4
    assert env.tasks(kind="review").status_code == 422
    assert env.tasks(before="00000000-0000-0000-0000-000000000000").status_code == 400


def test_viewers_can_read_the_history_and_other_organizations_cannot(
    env: Env, person: PersonFactory
) -> None:
    env.doc.ask.script(docs.docs_json())
    assert env.doc.draft().status_code == 200
    viewer = person("viewer@example.com")
    env.add_member(viewer, "viewer")
    assert len(env.tasks(who=viewer).json()["items"]) == 1

    stranger = person("stranger@example.com")
    other = env.client.post(f"{API}/orgs", json={"name": "Other"}, headers=stranger.headers)
    assert other.status_code in (200, 201), other.text
    assert env.tasks(who=stranger, org=other.json()["id"]).json()["items"] == []
    assert env.tasks(who=stranger).status_code == 404


def test_a_removed_repository_keeps_its_name_in_the_history(env: Env) -> None:
    env.doc.ask.script(docs.docs_json())
    assert env.doc.draft().status_code == 200
    with env.factory() as db:
        from app.db.models import Repository

        repo = db.get(Repository, env.doc.ask.repo_id)
        assert repo is not None
        db.delete(repo)
        db.commit()

    (item,) = env.tasks().json()["items"]
    assert item["repository_id"] is None and item["repository"] == docs.REPO
