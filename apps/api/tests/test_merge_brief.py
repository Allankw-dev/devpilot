"""The merge brief: `GET /orgs/{org_id}/pull-requests/{pr_id}/brief`.

Fixed rules over what is already known (the stored review and the import graph); no AI."""

import uuid
from collections.abc import Callable
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.db.models import PullRequestReview, ReviewFinding
from app.services.github.client import GitHubClient
from app.services.review.brief import BriefFinding, merge_brief
from app.services.review.impact import FileImpact, ImpactReport
from tests.conftest import Person, World
from tests.github_helpers import FakeGitHub, make_pr_file
from tests.member_helpers import join
from tests.review_helpers import ReviewEnv, finding, make_review_env, review_json
from tests.test_pr_impact import index

API = "/api/v1"
PersonFactory = Callable[[str], Person]


def impact(path: str, total: int = 0, tests: int = 0, **kw: Any) -> FileImpact:
    base: dict[str, Any] = {"status": "modified", "state": "known", "is_test": False}
    return FileImpact(path=path, total=total, direct=min(total, 1), tests=tests, **{**base, **kw})


def report(*files: FileImpact) -> ImpactReport:
    return ImpactReport(list(files), 0, 0, 0)


def order(files: list[FileImpact], *found: tuple[str, str]) -> list[str]:
    brief = merge_brief(report(*files), [BriefFinding(p, s) for p, s in found])
    return [f.path for f in brief.files if f.look_first]


# ---------- the rules ----------


def test_serious_findings_come_before_everything_else() -> None:
    files = [impact("wide.py", 90, 0), impact("medium.py"), impact("high.py"), impact("crit.py")]
    found = [("medium.py", "medium"), ("high.py", "high"), ("crit.py", "critical")]
    assert order(files, *found) == ["crit.py", "high.py", "medium.py", "wide.py"]


def test_files_others_depend_on_without_a_test_come_before_wide_but_tested_ones() -> None:
    files = [impact("tested.py", 40, 5), impact("untested.py", 3, 0)]
    assert order(files) == ["untested.py", "tested.py"]


def test_a_removed_file_that_is_still_imported_is_pointed_out() -> None:
    assert order([impact("gone.py", 2, 1, status="removed"), impact("unused.py", status="removed")]) == [
        "gone.py"
    ]


def test_small_tested_changes_tests_and_unknown_files_are_not_pushed_forward() -> None:
    files = [
        impact("small.py", 2, 1), impact("leaf.py", 0, 0), impact("tests/test_a.py", 30, 0, is_test=True),
        impact("new.py", state="not_indexed"),
    ]  # fmt: skip
    assert order(files) == []


def test_minor_findings_come_last() -> None:
    files = [impact("note.py"), impact("wide.py", 40, 5)]
    assert order(files, ("note.py", "info")) == ["wide.py", "note.py"]


def test_the_credential_scanner_can_flag_a_file_nothing_is_known_about() -> None:
    assert order([impact(".env", state="unread_language")], (".env", "critical")) == [".env"]


def test_each_file_carries_its_counts_so_the_place_can_be_checked() -> None:
    brief = merge_brief(
        report(impact("a.py", 12, 2)), [BriefFinding("a.py", "high"), BriefFinding("a.py", "low")]
    )
    (f,) = brief.files
    assert (f.findings, f.serious, f.worst) == (2, 1, "high")
    assert (f.impact.total, f.impact.tests) == (12, 2)


def test_findings_about_files_no_longer_changed_are_counted_not_lost() -> None:
    brief = merge_brief(report(impact("a.py")), [BriefFinding("gone.py", "high")])
    assert brief.unplaced_findings == 1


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
    return make_review_env(client, world, fake_github, gh_client, session_factory, gh_settings)


def get(e: ReviewEnv, who: Person | None = None, pr: Any = None) -> Any:
    return e.client.get(
        f"{API}/orgs/{e.world.org_id}/pull-requests/{pr or e.prs[1]}/brief",
        headers=(who or e.world.owner).headers,
    )


def reviewed(e: ReviewEnv) -> None:
    e.script(review_json([finding()]))
    assert e.run() == "ready"


def test_it_combines_the_review_and_the_impact(env: ReviewEnv) -> None:
    index(env)
    reviewed(env)
    res = get(env)
    assert res.status_code == 200, res.text
    body = res.json()
    assert (body["review_status"], body["review_stale"], body["findings"]) == ("ready", False, 1)
    assert body["reviewed_commit"] == "c" * 40 and body["indexed_commit"] == "a" * 40
    first = body["files"][0]
    assert first == {
        "path": "app/auth.py", "status": "modified", "look_first": True,
        "findings": 1, "serious": 1, "worst": "high",
        "state": "known", "is_test": False, "total": 2, "tests": 1,
    }  # fmt: skip
    assert [f["look_first"] for f in body["files"][1:]] == [False, False]


def test_without_a_review_or_an_index_it_still_lists_the_files_and_says_what_is_missing(
    env: ReviewEnv,
) -> None:
    body = get(env).json()
    assert (body["review_status"], body["index_status"], body["indexed_commit"]) == ("none", "none", None)
    assert len(body["files"]) == 3
    assert {f["state"] for f in body["files"]} == {"not_indexed", "unread_language"}


def test_a_review_of_older_code_is_marked(env: ReviewEnv) -> None:
    reviewed(env)
    env.touch_pr()
    assert get(env).json()["review_stale"] is True


def test_dismissed_findings_are_left_out(env: ReviewEnv) -> None:
    reviewed(env)
    with env.factory() as db:
        db.query(ReviewFinding).update({"status": "dismissed"})
        db.commit()
    body = get(env).json()
    assert body["findings"] == 0 and not any(f["look_first"] for f in body["files"])


def test_an_unfinished_review_lends_no_findings(env: ReviewEnv) -> None:
    reviewed(env)
    with env.factory() as db:
        db.query(PullRequestReview).update({"status": "failed"})
        db.commit()
    body = get(env).json()
    assert body["review_status"] == "failed" and body["findings"] == 0


def test_it_uses_no_ai_and_only_reads_github(env: ReviewEnv) -> None:
    index(env)
    env.fake.calls.clear()
    get(env)
    assert env.generation.requests == []
    calls = [c for c in env.fake.calls if not c.endswith("/access_tokens")]
    assert calls and all(c.startswith("GET ") for c in calls)


def test_viewers_may_read_it_and_outsiders_get_404(env: ReviewEnv, person: PersonFactory) -> None:
    viewer = person("viewer@example.com")
    join(env.client, env.world.org_id, viewer, "viewer", env.world.owner.headers)
    assert get(env, viewer).status_code == 200
    assert get(env, person("stranger@example.com")).status_code == 404
    assert get(env, pr=uuid.uuid4()).status_code == 404


def test_a_pull_request_too_large_to_read_whole_says_so(env: ReviewEnv) -> None:
    env.set_pr(1, files=[make_pr_file(f"app/f{i}.py", "@@ -1 +1 @@\n-a\n+b") for i in range(301)])
    assert get(env).json()["complete"] is False
