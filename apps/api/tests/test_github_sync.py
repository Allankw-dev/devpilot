from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session, sessionmaker

from app.db.models import Commit, GithubInstallation, PullRequest
from app.services.github import sync as sync_service
from app.services.github.client import GitHubClient
from app.services.github.sync import STALE_AFTER, begin_sync, release_sync, take_over_sync
from tests.conftest import World
from tests.github_helpers import (
    INSTALLATION_ID,
    FakeGitHub,
    connect,
    make_commit,
    make_pr,
    make_repo,
    make_run,
)

API = "/api/v1"


def installation(client: TestClient, w: World) -> dict[str, Any]:
    res = client.get(f"{API}/orgs/{w.org_id}/github", headers=w.owner.headers)
    inst: dict[str, Any] = res.json()["installations"][0]
    return inst


def resync(client: TestClient, w: World) -> dict[str, Any]:
    pk = installation(client, w)["id"]
    res = client.post(
        f"{API}/orgs/{w.org_id}/github/installations/{pk}/sync", headers=w.owner.headers
    )
    assert res.status_code == 202, res.text
    return installation(client, w)


def repos(client: TestClient, w: World) -> dict[str, dict[str, Any]]:
    """Every repository of the workspace, page by page, as the web app reads them."""
    found: dict[str, dict[str, Any]] = {}
    while True:
        res = client.get(
            f"{API}/orgs/{w.org_id}/repos",
            params={"limit": 100, "offset": len(found)},
            headers=w.owner.headers,
        )
        assert res.status_code == 200, res.text
        page = res.json()
        found |= {r["full_name"]: r for r in page}
        if len(page) < 100:
            return found


def overview(client: TestClient, w: World) -> dict[str, Any]:
    res = client.get(f"{API}/orgs/{w.org_id}/overview", headers=w.owner.headers)
    body: dict[str, Any] = res.json()
    return body


def connected(client: TestClient, w: World, fake: FakeGitHub) -> None:
    assert connect(client, fake, w.owner.headers, w.org_id).status_code == 200


# ---------- what a full sync stores ----------


def test_full_sync_stores_everything_the_dashboard_needs(
    client: TestClient, world: World, fake_github: FakeGitHub
) -> None:
    connected(client, world, fake_github)

    r = repos(client, world)
    api_repo, web_repo = r["octo-org/api"], r["octo-org/web"]
    assert api_repo["open_pull_requests"] == 2  # PR #3 is closed
    assert api_repo["open_issues"] == 1  # the PR that shows up in the issues API is not an issue
    assert api_repo["ci"] == "passing" and web_repo["ci"] == "failing"
    assert api_repo["language"] == "Python" and web_repo["language"] == "TypeScript"
    assert api_repo["last_commit_at"] is not None

    ov = overview(client, world)
    assert ov["repositories"] == 2 and ov["open_pull_requests"] == 2 and ov["open_issues"] == 1
    assert ov["ci"] == {"passing": 1, "failing": 1, "running": 0, "other": 0, "none": 0}
    assert ov["recent_commits"][0]["message"] == "Update deps"  # newest first
    assert ov["recent_commits"][0]["repository"] == "octo-org/web"


def test_commit_message_is_reduced_to_its_headline(
    client: TestClient, world: World, fake_github: FakeGitHub
) -> None:
    fake_github.data["octo-org/api"]["commits"].append(
        make_commit("e" * 40, date="2026-11-09T00:00:00Z")
    )
    connected(client, world, fake_github)
    assert overview(client, world)["recent_commits"][0]["message"] == "Fix bug"


def test_resync_is_idempotent(
    client: TestClient,
    world: World,
    fake_github: FakeGitHub,
    session_factory: sessionmaker[Session],
) -> None:
    connected(client, world, fake_github)
    with session_factory() as db:
        before = db.scalar(select(func.count()).select_from(PullRequest))
    resync(client, world)
    resync(client, world)
    with session_factory() as db:
        assert db.scalar(select(func.count()).select_from(PullRequest)) == before


def test_changes_on_github_are_picked_up(
    client: TestClient, world: World, fake_github: FakeGitHub
) -> None:
    connected(client, world, fake_github)
    d = fake_github.data["octo-org/api"]
    d["pulls_open"] = [make_pr(2, draft=True), make_pr(5)]  # #1 closed, #5 opened
    d["pulls_closed"] = [make_pr(1, "closed", merged=True), make_pr(3, "closed", merged=True)]
    resync(client, world)
    assert repos(client, world)["octo-org/api"]["open_pull_requests"] == 2


def test_open_item_missing_from_a_complete_listing_is_closed(
    client: TestClient, world: World, fake_github: FakeGitHub
) -> None:
    connected(client, world, fake_github)
    # PR #2 vanished from the open list and isn't in the recent-closed list either
    fake_github.data["octo-org/api"]["pulls_open"] = [make_pr(1)]
    resync(client, world)
    assert repos(client, world)["octo-org/api"]["open_pull_requests"] == 1


def test_repo_removed_from_installation_is_deleted_with_its_data(
    client: TestClient,
    world: World,
    fake_github: FakeGitHub,
    session_factory: sessionmaker[Session],
) -> None:
    connected(client, world, fake_github)
    fake_github.repos[INSTALLATION_ID] = [
        r for r in fake_github.repos[INSTALLATION_ID] if r["full_name"] != "octo-org/web"
    ]
    resync(client, world)
    assert set(repos(client, world)) == {"octo-org/api"}
    with session_factory() as db:
        assert (
            db.scalar(select(func.count()).select_from(Commit).where(Commit.sha == "c" * 40)) == 0
        )


def test_empty_repository_is_not_an_error(
    client: TestClient, world: World, fake_github: FakeGitHub
) -> None:
    fake_github.data["octo-org/web"]["empty"] = True  # commits endpoint answers 409
    connected(client, world, fake_github)
    inst = installation(client, world)
    assert inst["sync_status"] == "idle" and inst["sync_error"] is None


# ---------- failure handling ----------


def test_rate_limit_marks_sync_failed_with_a_clear_message(
    client: TestClient, world: World, fake_github: FakeGitHub
) -> None:
    fake_github.fail["/repos/octo-org/web/pulls"] = (
        403,
        {"x-ratelimit-remaining": "0", "x-ratelimit-reset": "1893456000"},
    )
    connected(client, world, fake_github)
    inst = installation(client, world)
    assert inst["sync_status"] == "failed" and "rate limit" in inst["sync_error"].lower()
    assert set(repos(client, world)) == {"octo-org/api", "octo-org/web"}  # the repo list is kept


def test_one_broken_repo_does_not_fail_the_whole_sync(
    client: TestClient, world: World, fake_github: FakeGitHub
) -> None:
    fake_github.fail["/repos/octo-org/web/pulls"] = (500, {})
    connected(client, world, fake_github)
    inst = installation(client, world)
    assert inst["sync_status"] == "idle"
    assert "1 of 2" in inst["sync_error"]
    assert repos(client, world)["octo-org/api"]["open_pull_requests"] == 2


def test_installation_deleted_on_github_is_reported(
    client: TestClient, world: World, fake_github: FakeGitHub
) -> None:
    connected(client, world, fake_github)
    fake_github.installations.pop(INSTALLATION_ID)
    inst = resync(client, world)
    assert inst["sync_status"] == "failed" and "not found on GitHub" in inst["sync_error"]


# ---------- the sync lock ----------


def test_only_one_sync_can_hold_the_slot(
    client: TestClient,
    world: World,
    fake_github: FakeGitHub,
    session_factory: sessionmaker[Session],
) -> None:
    connected(client, world, fake_github)
    with session_factory() as db:
        pk = db.scalar(select(GithubInstallation.id))
        assert begin_sync(db, pk) is True
        assert begin_sync(db, pk) is False  # already running

        stale = datetime.now(UTC) - STALE_AFTER - timedelta(minutes=1)
        db.execute(update(GithubInstallation).values(sync_started_at=stale))
        db.commit()
        assert begin_sync(db, pk) is True  # crashed worker's lock is taken over


def test_repo_with_issues_disabled_still_syncs_everything_else(
    client: TestClient, world: World, fake_github: FakeGitHub
) -> None:
    """Forks usually have Issues turned off, so GitHub answers 410. That must not throw away
    the pull requests, commits and CI runs that did load."""
    fake_github.add_installation()
    fake_github.add_repo(
        INSTALLATION_ID,
        make_repo(201, "octo-org/fork"),
        pulls_open=[make_pr(1)],
        commits=[make_commit("d" * 40, "Initial")],
        runs=[make_run(1)],
        issues_disabled=True,
    )
    connected(client, world, fake_github)

    fork = repos(client, world)["octo-org/fork"]
    assert fork["open_pull_requests"] == 1
    assert fork["open_issues"] == 0
    assert fork["ci"] == "passing"
    assert installation(client, world)["sync_error"] is None


# ---------- a listing cut short by the page limit ----------


def test_repositories_past_the_listing_limit_are_kept(
    client: TestClient,
    world: World,
    fake_github: FakeGitHub,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """GitHub lists 100 repositories a page and a sync reads at most MAX_REPO_PAGES pages. The
    repositories it didn't get to were deleted with all their data, as if they had been removed
    from the installation. Here one page is the limit and the known repositories are on page 2."""
    connected(client, world, fake_github)
    monkeypatch.setattr(sync_service, "MAX_REPO_PAGES", 1)
    monkeypatch.setattr(sync_service, "MAX_REPOS_PER_SYNC", 2)  # keeps the test quick
    known = fake_github.repos[INSTALLATION_ID]
    fake_github.repos[INSTALLATION_ID] = []
    for n in range(100):
        fake_github.add_repo(INSTALLATION_ID, make_repo(1000 + n, f"octo-org/extra-{n}"))
    fake_github.repos[INSTALLATION_ID].extend(known)

    inst = resync(client, world)

    listed = repos(client, world)
    assert {"octo-org/api", "octo-org/web"} <= set(listed)  # on page 2: unseen, not removed
    assert len(listed) == 102
    assert inst["sync_status"] == "idle"
    assert "more than 100 repositories" in inst["sync_error"]


def test_a_complete_listing_still_removes_what_left_the_installation(
    client: TestClient,
    world: World,
    fake_github: FakeGitHub,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    connected(client, world, fake_github)
    monkeypatch.setattr(sync_service, "MAX_REPO_PAGES", 1)  # 1 repository fits on one page
    fake_github.repos[INSTALLATION_ID] = [
        r for r in fake_github.repos[INSTALLATION_ID] if r["full_name"] != "octo-org/web"
    ]
    inst = resync(client, world)
    assert set(repos(client, world)) == {"octo-org/api"}
    assert inst["sync_error"] is None


# ---------- a sync the API already claimed ----------


def test_a_claimed_slot_is_taken_over_once(
    client: TestClient,
    world: World,
    fake_github: FakeGitHub,
    session_factory: sessionmaker[Session],
) -> None:
    """The API claims the slot, then queues the job with the claim's stamp. Celery can deliver
    that message twice; only the first delivery may run."""
    connected(client, world, fake_github)
    with session_factory() as db:
        pk = db.scalar(select(GithubInstallation.id))
        assert begin_sync(db, pk) is True
        stamp = db.scalar(select(GithubInstallation.sync_started_at))
        assert stamp is not None
        assert take_over_sync(db, pk, stamp) is True
        assert take_over_sync(db, pk, stamp) is False  # the duplicate delivery
        assert db.scalar(select(GithubInstallation.sync_status)) == "running"


def test_a_stamp_from_another_claim_takes_over_nothing(
    client: TestClient,
    world: World,
    fake_github: FakeGitHub,
    session_factory: sessionmaker[Session],
) -> None:
    connected(client, world, fake_github)
    with session_factory() as db:
        pk = db.scalar(select(GithubInstallation.id))
        assert begin_sync(db, pk) is True
        stamp = db.scalar(select(GithubInstallation.sync_started_at))
        assert stamp is not None
        assert take_over_sync(db, pk, stamp - timedelta(seconds=1)) is False

        release_sync(db, pk, "queue down")  # the slot is free: nothing to take over either
        assert take_over_sync(db, pk, stamp) is False


def test_a_claimed_sync_runs_once_and_a_redelivery_does_nothing(
    client: TestClient,
    world: World,
    fake_github: FakeGitHub,
    gh_client: GitHubClient,
    session_factory: sessionmaker[Session],
) -> None:
    connected(client, world, fake_github)
    with session_factory() as db:
        pk = db.scalar(select(GithubInstallation.id))
        assert begin_sync(db, pk) is True
        stamp = db.scalar(select(GithubInstallation.sync_started_at))
    assert stamp is not None

    assert sync_service.run_sync(session_factory, gh_client, pk, claim=stamp) is True
    assert sync_service.run_sync(session_factory, gh_client, pk, claim=stamp) is False
    assert installation(client, world)["sync_status"] == "idle"
