"""Every list the API returns comes in pages, so no workspace can make one request read or send
an unlimited number of rows."""

from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.orm import Session, sessionmaker

from app.db.models import (
    Invitation,
    Issue,
    Membership,
    PullRequest,
    Repository,
    TeamMember,
)
from app.main import app
from tests.conftest import Person, World
from tests.github_helpers import FakeGitHub, connect, make_repo
from tests.member_helpers import invite, join

API = "/api/v1"
MAX_PAGE = 100
SAME_MOMENT = datetime(2026, 12, 30, 12, 0, tzinfo=UTC)


def lists() -> dict[str, dict[str, Any]]:
    """Every GET route that answers with a plain list, by path."""
    found = {}
    for path, methods in app.openapi()["paths"].items():
        operation = methods.get("get", {})
        answer = operation.get("responses", {}).get("200", {}).get("content", {})
        if answer.get("application/json", {}).get("schema", {}).get("type") == "array":
            found[path] = operation
    return found


def test_every_list_has_a_page_size_with_a_maximum_and_a_way_to_the_next_page() -> None:
    assert len(lists()) >= 9  # the check sees the lists
    unlimited = []
    for path, operation in lists().items():
        params = {p["name"]: p["schema"] for p in operation.get("parameters", [])}
        limit = params.get("limit", {})
        if not (0 < limit.get("default", 0) <= limit.get("maximum", 0) <= MAX_PAGE):
            unlimited.append(path)
        elif "offset" not in params:
            unlimited.append(path)
    assert unlimited == []


@pytest.fixture
def full(
    client: TestClient,
    world: World,
    fake_github: FakeGitHub,
    person: Callable[[str], Person],
    session_factory: sessionmaker[Session],
) -> dict[str, str]:
    """A workspace with several rows in each list, all from the same moment: the order between them
    must still be fixed, or a row could show up on two pages and another on none."""
    owner, org = world.owner.headers, f"{API}/orgs/{world.org_id}"
    for n in range(5):
        fake_github.add_repo(777, make_repo(300 + n, f"octo-org/extra-{n}"))
    connect(client, fake_github, owner, world.org_id)
    team = client.post(f"{org}/teams", json={"name": "Platform"}, headers=owner).json()
    for n in range(4):
        someone = person(f"p{n}@example.com")
        assert join(client, world.org_id, someone, "member", owner).status_code == 200
        body = {"user_id": str(someone.id)}
        client.post(f"{org}/teams/{team['id']}/members", json=body, headers=owner)
        client.post(f"{org}/teams", json={"name": f"Team {n}"}, headers=owner)
        assert invite(client, world.org_id, f"new{n}@example.com", "member", owner).status_code == 201
    with session_factory() as db:
        for model in (Membership, TeamMember, Invitation):
            db.execute(update(model).values(created_at=SAME_MOMENT))
        db.execute(update(Repository).values(pushed_at=SAME_MOMENT, full_name="octo-org/same"))
        for repo_id in db.scalars(select(Repository.id)).all():  # the same number in every repository
            for kind in (Issue, PullRequest):
                db.add(kind(repo_id=repo_id, number=9001, title="Same", state="open", gh_updated_at=SAME_MOMENT, html_url="https://github.com/x"))
        db.commit()
    return {
        "repos": f"{org}/repos",
        "members": f"{org}/members",
        "invitations": f"{org}/invitations",
        "teams": f"{org}/teams",
        "issues": f"{org}/issues",
        "pull requests": f"{org}/pull-requests",
        "team members": f"{org}/teams/{team['id']}/members",
    }


@pytest.mark.parametrize(
    "name",
    ["repos", "members", "invitations", "teams", "team members", "issues", "pull requests"],
)
def test_the_pages_together_are_the_whole_list(
    client: TestClient, world: World, full: dict[str, str], name: str
) -> None:
    def get(**params: int) -> list[dict[str, Any]]:
        res = client.get(full[name], params=params, headers=world.owner.headers)
        assert res.status_code == 200, res.text
        rows: list[dict[str, Any]] = res.json()
        return rows

    everything = get()
    assert len(everything) >= 4
    pages = [get(limit=2, offset=at) for at in range(0, len(everything) + 1, 2)]
    assert [len(p) for p in pages[:2]] == [2, 2]
    assert [row for page in pages for row in page] == everything
    assert get(offset=len(everything)) == []


@pytest.mark.parametrize("params", [{"limit": 0}, {"limit": MAX_PAGE + 1}, {"offset": -1}])
def test_a_page_outside_the_limits_is_refused(
    client: TestClient, world: World, full: dict[str, str], params: dict[str, int]
) -> None:
    for url in full.values():
        assert client.get(url, params=params, headers=world.owner.headers).status_code == 422
