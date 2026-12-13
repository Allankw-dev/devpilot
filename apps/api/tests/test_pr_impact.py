"""What a pull request could affect: `GET /orgs/{org_id}/pull-requests/{pr_id}/impact`.

Worked out from stored import statements; no AI and nothing written."""

import uuid
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import update
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.db.models import (
    CodeImport,
    GithubInstallation,
    MappedFile,
    PullRequest,
    RepositoryIndex,
)
from app.services.github.client import GitHubClient
from app.services.indexing.graph import Link, RepoGraph
from app.services.review.impact import ChangedPath, pull_request_impact
from tests.conftest import Person, World
from tests.github_helpers import FakeGitHub, make_pr_file
from tests.member_helpers import join
from tests.review_helpers import ReviewEnv, make_review_env

API = "/api/v1"
PersonFactory = Callable[[str], Person]


def graph(*links: tuple[str, str], extra: tuple[str, ...] = ()) -> RepoGraph:
    """(importer, imported) pairs, plus files nothing imports."""
    paths = frozenset({p for pair in links for p in pair} | set(extra))
    g = RepoGraph(indexed=paths, analyzed=frozenset(p for p in paths if p.endswith((".py", ".ts"))))
    for source, target in links:
        link = Link(source, 1, target, target, "internal")
        g.links.append(link)
        g.imports_of.setdefault(source, []).append(link)
        g.importers_of.setdefault(target, []).append(link)
    return g


def changed(path: str, status: str = "modified", previous: str | None = None) -> ChangedPath:
    return ChangedPath(path, status, previous)


# ---------- working it out ----------


def test_affected_files_are_found_through_other_files_nearest_first() -> None:
    g = graph(("app/service.py", "app/db.py"), ("app/api.py", "app/service.py"))
    (f,) = pull_request_impact(g, [changed("app/db.py")]).files
    assert (f.state, f.direct, f.total) == ("known", 1, 2)
    assert [(a.path, a.depth) for a in f.files] == [("app/service.py", 1), ("app/api.py", 2)]


def test_a_file_reached_from_two_changes_is_counted_once_and_changed_files_are_not_counted() -> None:
    g = graph(("app/api.py", "app/a.py"), ("app/api.py", "app/b.py"), ("app/b.py", "app/a.py"))
    report = pull_request_impact(g, [changed("app/a.py"), changed("app/b.py")])
    assert report.affected == 1  # only api.py: b.py is itself part of the change


def test_tests_count_when_they_reach_the_file_even_through_another() -> None:
    g = graph(
        ("app/service.py", "app/db.py"), ("tests/test_service.py", "app/service.py"),
        ("app/main.py", "app/util.py"),
    )  # fmt: skip
    report = pull_request_impact(g, [changed("app/db.py"), changed("app/util.py")])
    assert {f.path: f.tests for f in report.files} == {"app/db.py": 1, "app/util.py": 0}
    assert report.untested == 1


def test_tests_and_removed_files_are_never_called_untested() -> None:
    g = graph(("app/main.py", "app/old.py"), extra=("tests/test_x.py",))
    report = pull_request_impact(g, [changed("tests/test_x.py"), changed("app/old.py", "removed")])
    assert report.untested == 0 and report.changed_tests == 1


def test_what_is_not_known_is_said_never_shown_as_zero() -> None:
    g = graph(("app/main.py", "app/util.py"), extra=("README.md",))
    report = pull_request_impact(
        g, [changed("app/new.py", "added"), changed("README.md"), changed("main.go", "added")]
    )
    assert {f.path: f.state for f in report.files} == {
        "app/new.py": "not_indexed", "README.md": "unread_language", "main.go": "unread_language",
    }  # fmt: skip
    assert report.untested == 0 and report.affected == 0


def test_a_renamed_file_is_looked_up_under_its_old_name() -> None:
    g = graph(("app/main.py", "app/old.py"))
    (f,) = pull_request_impact(g, [changed("app/new.py", "renamed", "app/old.py")]).files
    assert (f.path, f.state, f.total) == ("app/new.py", "known", 1)


def test_the_widest_reach_comes_first_and_unknown_files_last() -> None:
    g = graph(("a.py", "wide.py"), ("b.py", "wide.py"), ("a.py", "narrow.py"))
    report = pull_request_impact(
        g, [changed("unknown.py"), changed("narrow.py"), changed("wide.py")]
    )
    assert [f.path for f in report.files] == ["wide.py", "narrow.py", "unknown.py"]


def test_a_long_list_is_cut_but_counted_in_full() -> None:
    g = graph(*((f"app/m{i:03}.py", "app/db.py") for i in range(80)), ("tests/test_z.py", "app/m079.py"))
    (f,) = pull_request_impact(g, [changed("app/db.py")]).files
    assert f.total == 81 and len(f.files) == 50 and f.truncated
    assert f.tests == 1  # found beyond the part that is listed


# ---------- the route ----------


@pytest.fixture
def env(
    client: TestClient,
    world: World,
    fake_github: FakeGitHub,
    gh_client: GitHubClient,
    session_factory: sessionmaker[Session],
    gh_settings: Settings,
) -> ReviewEnv:
    e = make_review_env(client, world, fake_github, gh_client, session_factory, gh_settings)
    e.set_pr(1, files=[make_pr_file("app/auth.py", "@@ -1 +1 @@\n-a\n+b", deletions=1)])
    return e


def index(e: ReviewEnv) -> None:
    with e.factory() as db:
        pr = db.get(PullRequest, e.prs[1])
        assert pr is not None
        db.add(
            RepositoryIndex(
                repo_id=pr.repo_id, status="mapped", map_commit_sha="a" * 40,
                mapped_at=datetime.now(UTC),
            )  # fmt: skip
        )
        for path in ("app/auth.py", "app/api.py", "tests/test_api.py"):
            db.add(MappedFile(repo_id=pr.repo_id, path=path))
        for path, spec in (("app/api.py", "app.auth"), ("tests/test_api.py", "app.api")):
            db.add(CodeImport(repo_id=pr.repo_id, path=path, spec=spec, line=3, language="python"))
        db.commit()


def get(e: ReviewEnv, who: Person | None = None, org: Any = None, pr: Any = None) -> Any:
    return e.client.get(
        f"{API}/orgs/{org or e.world.org_id}/pull-requests/{pr or e.prs[1]}/impact",
        headers=(who or e.world.owner).headers,
    )


def test_the_report_names_the_commit_it_was_worked_out_from(env: ReviewEnv) -> None:
    index(env)
    res = get(env)
    assert res.status_code == 200, res.text
    assert res.json() == {
        "index_status": "ready", "commit_sha": "a" * 40, "complete": True,
        "affected": 2, "untested": 0, "changed_tests": 0,
        "files": [{
            "path": "app/auth.py", "status": "modified", "state": "known", "is_test": False,
            "direct": 1, "total": 2, "tests": 1, "truncated": False,
            "files": [{"path": "app/api.py", "depth": 1}, {"path": "tests/test_api.py", "depth": 2}],
        }],
    }  # fmt: skip


def test_without_an_index_it_says_so_and_does_not_ask_github(env: ReviewEnv) -> None:
    before = len(env.fake.calls)
    body = get(env).json()
    assert body["index_status"] == "none" and body["files"] == []
    assert len(env.fake.calls) == before


def test_no_ai_request_is_made(env: ReviewEnv) -> None:
    index(env)
    get(env)
    assert env.generation.requests == []


def test_viewers_may_read_it_and_outsiders_get_404(env: ReviewEnv, person: PersonFactory) -> None:
    index(env)
    viewer = person("viewer@example.com")
    join(env.client, env.world.org_id, viewer, "viewer", env.world.owner.headers)
    assert get(env, viewer).status_code == 200
    stranger = person("stranger@example.com")
    assert get(env, stranger).status_code == 404
    other = env.client.post(f"{API}/orgs", json={"name": "Other"}, headers=stranger.headers).json()
    assert get(env, stranger, org=other["id"]).status_code == 404
    assert get(env, pr=uuid.uuid4()).status_code == 404


def test_a_suspended_installation_is_refused(env: ReviewEnv) -> None:
    from datetime import UTC, datetime

    index(env)
    with env.factory() as db:
        db.execute(update(GithubInstallation).values(suspended_at=datetime.now(UTC)))
        db.commit()
    assert get(env).status_code == 409
