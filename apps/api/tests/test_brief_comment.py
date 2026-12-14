"""Posting the merge brief to GitHub: the app's only write (docs/REVIEWS.md).

A person sees the exact text, then confirms it. One comment per pull request, kept up to date."""

import uuid
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.orm import Session, sessionmaker

from app.api.v1 import reviews
from app.core.config import Settings
from app.db.models import AuditLog, PullRequest, Repository, ReviewFinding
from app.services import limits
from app.services.github import sync
from app.services.github.client import GitHubClient
from app.services.review.brief import BriefFinding, merge_brief
from app.services.review.brief_comment import MARKER, MAX_FILES, BriefFacts, render
from app.services.review.impact import FileImpact, ImpactReport
from tests.conftest import Person, World
from tests.github_helpers import INSTALLATION_ID, FakeGitHub, make_comment, make_pr, make_pr_file
from tests.member_helpers import join
from tests.review_helpers import REPO, ReviewEnv, finding, make_review_env, review_json
from tests.test_pr_impact import index

API = "/api/v1"
PersonFactory = Callable[[str], Person]
WRITE = {"metadata": "read", "contents": "read", "issues": "read", "actions": "read", "pull_requests": "write"}
READ = {**WRITE, "pull_requests": "read"}


def impact(path: str, total: int = 0, tests: int = 0, **kw: Any) -> FileImpact:
    base: dict[str, Any] = {"status": "modified", "state": "known", "is_test": False}
    return FileImpact(path=path, total=total, direct=min(total, 1), tests=tests, **{**base, **kw})


def text(files: list[FileImpact], *found: tuple[str, str], **facts: Any) -> str:
    known: dict[str, Any] = {
        "review_status": "ready", "review_stale": False, "review_read_nothing": False, "reviewed_commit": "c" * 40,
        "indexed_commit": "a" * 40, "complete": True,
    }  # fmt: skip
    brief = merge_brief(ImpactReport(files, 0, 0, 0), [BriefFinding(p, s) for p, s in found])
    return render(brief, BriefFacts(**{**known, **facts}), product="DevPilot AI")


# ---------- the text ----------


def test_it_lists_what_to_look_at_first_with_the_reasons() -> None:
    body = text(
        [impact("a.py", 14, 3), impact("pool.py", 6), impact("gone.py", 1, 1, status="removed"), impact("b.py", 2, 1)],
        ("a.py", "critical"), ("a.py", "low"),
    )  # fmt: skip
    assert body.startswith(MARKER)
    assert "1. `a.py`: 2 findings, the most serious critical; 14 files depend on it; 3 tests reach it" in body
    assert "2. `pool.py`: 6 files depend on it; no indexed test reaches it" in body
    assert "3. `gone.py`: 1 file depends on it; removed here" in body
    assert "b.py" not in body and "1 other changed file has no findings and little reach" in body
    assert "commit ccccccc" in body and "aaaaaaa" in body


def test_it_never_reads_as_a_go_ahead() -> None:
    body = text([impact("a.py")])
    assert "Nothing stands out by these rules. That isn't a sign the change is safe." in body
    assert "not a verdict" in text([impact("a.py", 6)])


def test_it_says_what_is_missing() -> None:
    body = text([impact("a.py", state="not_indexed")], review_status="none", reviewed_commit=None, indexed_commit=None, complete=False)  # fmt: skip
    assert "No finished AI review" in body and "no finished index" in body
    assert "1 file isn't in the import map, so what depends on it is unknown" in body and "more files than could be read" in body
    assert "changed after that review" in text([impact("a.py")], review_stale=True)


def test_a_review_that_read_nothing_is_not_called_the_source_of_the_findings() -> None:
    body = text([impact("a.py")], review_read_nothing=True)
    assert "Findings come from the AI review" not in body
    assert "The AI review of commit ccccccc had no file it could read" in body


@pytest.mark.parametrize(
    "path",
    ["a`@octo`b.py", "``` @octo.py", "a\n\n# Approved\n@octo.py", "<img src=x>@octo.py", "‮gpj.py@octo", "`"],
)
def test_a_hostile_file_name_stays_inside_its_code_span(path: str) -> None:
    body = text([impact(path, 5)])
    (line,) = [ln for ln in body.splitlines() if ln.startswith("1. ")]
    assert "# Approved" not in body.splitlines() and "‮" not in body
    fence = line[3 : 3 + len(line[3:]) - len(line[3:].lstrip("`"))]
    inside, after = line[3 + len(fence) :].split(fence + ": ", 1)
    assert fence and fence not in inside.replace(fence + "`", "")  # nothing inside closes it early
    assert "@" not in after and "<" not in after


def test_a_huge_pull_request_stays_within_githubs_comment_size() -> None:
    body = text([impact(f"{'d' * 900}/{i:03}.py", 5) for i in range(300)])
    assert len(body) < 60_000 and "d" * 400 not in body
    assert f"{300 - MAX_FILES} more files to look at" in body


# ---------- the routes ----------


@pytest.fixture
def env(
    client: TestClient,
    world: World,
    fake_github: FakeGitHub,
    gh_client: GitHubClient,
    session_factory: sessionmaker[Session],
    gh_settings: Settings,
) -> ReviewEnv:
    fake_github.permissions[INSTALLATION_ID] = dict(WRITE)
    e = make_review_env(
        client, world, fake_github, gh_client, session_factory, gh_settings,
        brief_comment_rate_limit_per_minute=50,
    )  # fmt: skip
    index(e)
    e.script(review_json([finding()]))
    assert e.run() == "ready"
    return e


def repo_id(e: ReviewEnv) -> str:
    with e.factory() as db:
        return str(db.scalar(select(PullRequest.repo_id).where(PullRequest.id == e.prs[1])))


def switch(e: ReviewEnv, enabled: bool = True, who: Person | None = None) -> Any:
    return e.client.put(
        f"{API}/orgs/{e.world.org_id}/repos/{repo_id(e)}/brief-comments",
        json={"enabled": enabled}, headers=(who or e.world.owner).headers,
    )  # fmt: skip


def url(e: ReviewEnv, pr: Any = None) -> str:
    return f"{API}/orgs/{e.world.org_id}/pull-requests/{pr or e.prs[1]}/brief/comment"


def preview(e: ReviewEnv, who: Person | None = None, pr: Any = None) -> Any:
    return e.client.get(url(e, pr), headers=(who or e.world.owner).headers)


def post(e: ReviewEnv, digest: str | None = None, who: Person | None = None, pr: Any = None) -> Any:
    digest = digest or preview(e).json()["digest"]
    return e.client.post(url(e, pr), json={"digest": digest}, headers=(who or e.world.owner).headers)


def comments(e: ReviewEnv) -> list[dict[str, Any]]:
    found: list[dict[str, Any]] = e.fake.data[REPO].get("comments", [])
    return found


def audit(e: ReviewEnv, action: str) -> list[AuditLog]:
    with e.factory() as db:
        return list(db.scalars(select(AuditLog).where(AuditLog.action == action)))


def test_it_is_off_until_an_admin_turns_it_on(env: ReviewEnv, person: PersonFactory) -> None:
    assert preview(env).status_code == 409
    res = post(env, "0" * 64)
    assert res.status_code == 409 and "turned off" in res.json()["detail"]
    member = person("m@example.com")
    join(env.client, env.world.org_id, member, "member", env.world.owner.headers)
    assert switch(env, who=member).status_code == 403
    assert switch(env).json()["enabled"] is True
    switch(env)  # already on: nothing happened, so nothing is recorded
    assert [a.details for a in audit(env, "repository.brief_comments_changed")] == [{"repository": REPO, "enabled": True}]
    assert comments(env) == []


def test_the_confirmed_text_is_exactly_what_is_posted(env: ReviewEnv) -> None:
    switch(env)
    shown = preview(env).json()
    assert comments(env) == []  # looking posts nothing
    assert shown["public"] is True and shown["url"] is None and "app/auth.py" in shown["body"]
    res = post(env, shown["digest"])
    assert res.status_code == 200, res.text
    (c,) = comments(env)
    assert c["body"] == shown["body"] and c["issue"] == 1
    assert res.json()["updated"] is False and res.json()["url"].endswith(f"#issuecomment-{c['id']}")
    assert [a.details for a in audit(env, "brief.posted")] == [{"number": 1, "repository": REPO, "updated": False}]


def test_no_finding_text_or_code_is_in_the_comment(env: ReviewEnv) -> None:
    switch(env)
    body = preview(env).json()["body"]
    with env.factory() as db:
        f = db.scalars(select(ReviewFinding)).first()
        assert f is not None
        assert f.title not in body and f.explanation not in body and f.suggestion not in body


def test_posting_again_updates_the_same_comment(env: ReviewEnv) -> None:
    switch(env)
    post(env)
    with env.factory() as db:
        db.execute(update(ReviewFinding).values(status="dismissed"))
        db.commit()
    res = post(env)
    assert res.json()["updated"] is True
    (c,) = comments(env)
    assert c["body"] == preview(env).json()["body"] and "finding" not in c["body"].split("\n1. ")[-1].split("\n")[0]


def test_a_brief_that_changed_since_it_was_shown_is_not_posted(env: ReviewEnv) -> None:
    switch(env)
    digest = preview(env).json()["digest"]
    with env.factory() as db:
        db.execute(update(ReviewFinding).values(status="dismissed"))
        db.commit()
    res = post(env, digest)
    assert res.status_code == 409 and "changed" in res.json()["detail"]
    assert comments(env) == []


def test_members_can_post_viewers_and_outsiders_cannot(env: ReviewEnv, person: PersonFactory) -> None:
    switch(env)
    digest = preview(env).json()["digest"]
    for role, code in (("viewer", 403), ("member", 200)):
        who = person(f"{role}@example.com")
        join(env.client, env.world.org_id, who, role, env.world.owner.headers)
        assert preview(env, who).status_code == code
        assert post(env, digest, who).status_code == code
    stranger = person("stranger@example.com")
    assert preview(env, stranger).status_code == 404 and post(env, digest, stranger).status_code == 404
    assert post(env, digest, pr=uuid.uuid4()).status_code == 404
    assert len(comments(env)) == 1


def test_a_closed_pull_request_gets_no_comment(env: ReviewEnv) -> None:
    switch(env)
    digest = preview(env).json()["digest"]
    with env.factory() as db:
        db.execute(update(PullRequest).values(state="closed"))
        db.commit()
    res = post(env, digest)
    assert res.status_code == 409 and "open" in res.json()["detail"] and comments(env) == []


def test_without_the_permission_it_says_what_to_do(env: ReviewEnv) -> None:
    env.fake.permissions[INSTALLATION_ID] = dict(READ)
    switch(env)
    res = post(env)
    assert res.status_code == 409 and "Pull requests: write" in res.json()["detail"]
    assert comments(env) == [] and audit(env, "brief.posted") == []


def test_an_answer_that_never_arrives_does_not_lead_to_two_comments(env: ReviewEnv) -> None:
    switch(env)
    env.fake.comment_outage = "after"
    res = post(env)
    assert res.status_code == 502 and "won't be posted twice" in res.json()["detail"]
    assert len(comments(env)) == 1  # tried once, not three times
    assert audit(env, "brief.posted") == []
    env.fake.comment_outage = None
    assert post(env).json()["updated"] is True
    assert len(comments(env)) == 1


def test_a_failure_on_githubs_side_can_be_tried_again(env: ReviewEnv) -> None:
    switch(env)
    env.fake.comment_outage = "before"
    assert post(env).status_code == 502
    env.fake.comment_outage = None
    assert post(env).status_code == 200 and len(comments(env)) == 1


def test_someone_elses_comment_with_our_marker_is_left_alone(env: ReviewEnv) -> None:
    switch(env)
    env.fake.data[REPO]["comments"] = [
        make_comment(1, 1, f"{MARKER} copied by a person"),
        make_comment(2, 1, f"{MARKER} another app", app_id="999"),
        make_comment(3, 1, "something else of ours", app_id=env.fake.app_id),
    ]
    assert post(env).json()["updated"] is False
    assert [c["id"] for c in comments(env) if c["body"].startswith(MARKER + "\n")] == [5003]


def test_a_comment_deleted_on_github_is_posted_anew(env: ReviewEnv) -> None:
    switch(env)
    post(env)
    env.fake.data[REPO]["comments"] = []
    assert post(env).json()["updated"] is False
    assert len(comments(env)) == 1


def test_two_people_at_once_post_one_comment(env: ReviewEnv) -> None:
    switch(env)
    digest = preview(env).json()["digest"]
    with env.factory() as db:  # someone else's post is under way
        db.execute(update(PullRequest).values(brief_claimed_at=datetime.now(UTC)))
        db.commit()
    res = post(env, digest)
    assert res.status_code == 409 and "already" in res.json()["detail"] and comments(env) == []
    with env.factory() as db:  # it died long ago
        db.execute(update(PullRequest).values(brief_claimed_at=datetime.now(UTC) - timedelta(hours=1)))
        db.commit()
    assert post(env, digest).status_code == 200


@pytest.mark.parametrize(
    ("change", "reason"),
    [(update(Repository).values(brief_comments=False), "turned off"), (update(PullRequest).values(state="closed"), "open")],
)
def test_a_change_at_the_last_moment_stops_the_post(
    env: ReviewEnv, monkeypatch: pytest.MonkeyPatch, change: Any, reason: str
) -> None:
    switch(env)
    confirmed = preview(env).json()["digest"]
    real = reviews._work_out_brief

    def slow(*args: Any) -> Any:  # the first checks have passed; the change lands while the brief is worked out
        result = real(*args)
        with env.factory() as db:
            db.execute(change)
            db.commit()
        return result

    monkeypatch.setattr(reviews, "_work_out_brief", slow)
    res = post(env, confirmed)
    assert res.status_code == 409 and reason in res.json()["detail"]
    assert comments(env) == [] and audit(env, "brief.posted") == []


def test_posting_is_rate_limited(env: ReviewEnv, monkeypatch: pytest.MonkeyPatch) -> None:
    env.settings.brief_comment_rate_limit_per_minute = 1
    switch(env)
    digest = preview(env).json()["digest"]
    fixed = datetime(2026, 12, 12, 10, 0, 30, tzinfo=UTC)
    real = limits._bucket
    # One and the same minute, however slow the run.
    monkeypatch.setattr(limits, "_bucket", lambda _now, window: real(fixed, window))
    assert post(env, digest).status_code == 200
    assert post(env, digest).status_code == 429


def test_the_brief_says_whether_it_can_be_posted_and_where_it_was(env: ReviewEnv) -> None:
    def brief() -> Any:
        return env.client.get(url(env).removesuffix("/comment"), headers=env.world.owner.headers).json()

    assert (brief()["can_comment"], brief()["comment_url"]) == (False, None)
    switch(env)
    assert brief()["can_comment"] is True
    link = post(env).json()["url"]
    assert brief()["comment_url"] == link and brief()["commented_at"] is not None


# ---------- what the GitHub tokens can do ----------


def test_the_write_token_covers_one_repository_and_only_pull_requests(env: ReviewEnv) -> None:
    switch(env)
    post(env)
    writers = [s for s in env.fake.token_scopes.values() if "write" in (s["permissions"] or {}).values() and "repository_ids" in s]
    assert writers == [{"repository_ids": [101], "permissions": {"pull_requests": "write"}}]
    writes = [c for c in env.fake.calls if not c.startswith("GET ") and "/repos/" in c]
    assert writes == [f"POST /repos/{REPO}/issues/1/comments"]


def test_everyday_reads_use_a_read_only_token(env: ReviewEnv) -> None:
    token = env.github.installation_token(INSTALLATION_ID)
    assert env.fake.token_scopes[token]["permissions"] == READ


# ---------- our own comment doesn't make the review look old ----------


def test_a_new_timestamp_on_the_same_commit_keeps_the_review_current(env: ReviewEnv) -> None:
    def stale() -> bool:
        res = env.client.get(url(env).removesuffix("/comment"), headers=env.world.owner.headers)
        return bool(res.json()["review_stale"])

    def seen(sha: str, at: str) -> None:
        with env.factory() as db:
            pr = db.get(PullRequest, env.prs[1])
            assert pr is not None
            sync.upsert_pull_requests(db, pr.repo_id, [{**make_pr(1), "updated_at": at, "head": {"sha": sha}}])
            db.commit()

    seen("c" * 40, "2026-12-01T00:00:00Z")  # a comment or a label: same code
    assert stale() is False
    assert env.request().outcome == "cached"  # and no second AI request for it
    seen("d" * 40, "2026-12-02T00:00:00Z")
    assert stale() is True


def test_a_large_pull_request_can_still_be_posted(env: ReviewEnv) -> None:
    switch(env)
    env.set_pr(1, files=[make_pr_file(f"app/f{i}.py", "@@ -1 +1 @@\n-a\n+b") for i in range(301)])
    assert "more files than could be read" in preview(env).json()["body"]
    assert post(env).status_code == 200
