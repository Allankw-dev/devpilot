"""The review page's changed files: `GET /orgs/{org_id}/pull-requests/{pr_id}/files`."""

import uuid
from collections.abc import Callable
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import update
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.db.models import AuditLog, GithubInstallation
from app.services.github.client import GitHubClient
from app.services.review import files as files_module
from app.services.review.diff import parse_patch
from app.services.review.files import changed_files
from tests.conftest import Person, World
from tests.github_helpers import FakeGitHub, make_pr_file
from tests.review_helpers import REPO, ReviewEnv, make_review_env

API = "/api/v1"
TOKEN = "ghp_" + "a1B2c3D4e5" * 4  # looks like a GitHub token
PATCH = "@@ -10,4 +10,5 @@ def login(user):\n     check(user)\n-    return ok\n+    if retry:\n+        again()\n+    return ok\n     log()"
PersonFactory = Callable[[str], Person]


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
    e.set_pr(1, files=[make_pr_file("app/auth.py", PATCH, deletions=1)])
    return e


def get(e: ReviewEnv, who: Person | None = None, number: int = 1, org: Any = None) -> Any:
    return e.client.get(
        f"{API}/orgs/{org or e.world.org_id}/pull-requests/{e.prs[number]}/files",
        headers=(who or e.world.owner).headers,
    )


# ---------- what comes back ----------


def test_changed_files_come_back_with_old_and_new_line_numbers(env: ReviewEnv) -> None:
    res = get(env)
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["complete"] is True and body["withheld_lines"] == 0
    assert body["files_url"].endswith("/pull/1/files")
    (f,) = body["files"]
    assert (f["path"], f["status"], f["additions"], f["deletions"]) == ("app/auth.py", "modified", 3, 1)
    assert f["patch_available"] and not f["truncated"] and not f["omitted"]
    (hunk,) = f["hunks"]
    assert hunk["header"] == "@@ -10,4 +10,5 @@"
    assert [(ln["kind"], ln["old_no"], ln["new_no"], ln["text"]) for ln in hunk["lines"]] == [
        ("ctx", 10, 10, "    check(user)"),
        ("del", 11, None, "    return ok"),
        ("add", None, 11, "    if retry:"),
        ("add", None, 12, "        again()"),
        ("add", None, 13, "    return ok"),
        ("ctx", 12, 14, "    log()"),
    ]


def test_credential_lines_never_reach_the_browser_added_or_removed(env: ReviewEnv) -> None:
    patch = f"@@ -1,2 +1,2 @@\n-OLD = '{TOKEN}'\n+NEW = '{TOKEN}'\n keep = 1"
    key = (
        "@@ -0,0 +1,4 @@\n+-----BEGIN RSA PRIVATE KEY-----\n+MIIEowIBAAKCAQEA\n"
        "+abcdefghij\n+-----END RSA PRIVATE KEY-----"
    )
    env.set_pr(1, files=[make_pr_file("cfg.py", patch), make_pr_file("id_rsa", key, status="added")])
    res = get(env)
    assert TOKEN not in res.text and "MIIEowIBAAKCAQEA" not in res.text
    body = res.json()
    assert body["withheld_lines"] == 6  # both token lines and the whole key block
    texts = [ln["text"] for ln in body["files"][0]["hunks"][0]["lines"]]
    assert texts[:2] == ["[line withheld: looked like a credential]"] * 2 and texts[2] == "keep = 1"


def test_binary_files_and_renames_are_listed_without_a_diff(env: ReviewEnv) -> None:
    env.set_pr(
        1,
        files=[
            make_pr_file("logo.png", None, status="added", additions=0),
            make_pr_file("new/name.py", None, status="renamed", previous="old/name.py", additions=0),
        ],
    )
    first, second = get(env).json()["files"]
    assert first["path"] == "logo.png" and first["patch_available"] is False and first["hunks"] == []
    assert (second["status"], second["previous_path"]) == ("renamed", "old/name.py")


def test_reading_the_diff_only_reads_github_and_records_nothing(env: ReviewEnv) -> None:
    env.fake.calls.clear()
    assert get(env).status_code == 200
    api_calls = [c for c in env.fake.calls if not c.endswith("/access_tokens")]
    assert api_calls and all(c.startswith("GET ") for c in api_calls)
    assert all("/pulls/1/files" in c for c in api_calls)
    with env.factory() as db:
        assert db.query(AuditLog).filter(AuditLog.action.like("%file%")).count() == 0


# ---------- who may see it, and what stops it ----------


def test_viewers_may_read_it_and_other_organizations_get_404(
    env: ReviewEnv, person: PersonFactory
) -> None:
    viewer = person("viewer@example.com")
    res = env.client.post(
        f"{API}/orgs/{env.world.org_id}/members",
        json={"email": viewer.email, "role": "viewer"},
        headers=env.world.owner.headers,
    )
    assert res.status_code in (200, 201), res.text
    assert get(env, who=viewer).status_code == 200

    stranger = person("stranger@example.com")
    other = env.client.post(f"{API}/orgs", json={"name": "Other"}, headers=stranger.headers)
    assert get(env, who=stranger, org=other.json()["id"]).status_code == 404


def test_an_unknown_pull_request_is_404(env: ReviewEnv) -> None:
    res = env.client.get(
        f"{API}/orgs/{env.world.org_id}/pull-requests/{uuid.uuid4()}/files",
        headers=env.world.owner.headers,
    )
    assert res.status_code == 404


def test_a_suspended_installation_is_refused_without_calling_github(env: ReviewEnv) -> None:
    with env.factory() as db:
        db.execute(update(GithubInstallation).values(suspended_at=GithubInstallation.created_at))
        db.commit()
    env.fake.calls.clear()
    res = get(env)
    assert res.status_code == 409 and "suspended" in res.json()["detail"]
    assert [c for c in env.fake.calls if "/pulls/" in c] == []


@pytest.mark.parametrize(("status", "expected"), [(404, 404), (500, 502)])
def test_github_errors_are_clear(env: ReviewEnv, status: int, expected: int) -> None:
    env.fake.fail[f"/repos/{REPO}/pulls/1/files"] = (status, {})
    res = get(env)
    assert res.status_code == expected


# ---------- size caps ----------


def _patch(lines: int) -> str:
    return f"@@ -0,0 +1,{lines} @@\n" + "\n".join(f"+line {i}" for i in range(lines))


def test_long_files_are_cut_and_huge_pull_requests_leave_files_out(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(files_module, "MAX_LINES_PER_FILE", 5)
    monkeypatch.setattr(files_module, "MAX_TOTAL_LINES", 8)
    raw = [
        {"filename": "a.py", "patch": _patch(7)},  # cut to 5
        {"filename": "b.py", "patch": _patch(4)},  # only 3 lines of room left
        {"filename": "c.py", "patch": _patch(2)},  # nothing left: omitted
    ]
    a, b, c = changed_files(raw, complete=False).files
    assert (sum(len(h.lines) for h in a.hunks), a.truncated) == (5, True)
    assert (sum(len(h.lines) for h in b.hunks), b.truncated) == (3, True)
    assert (c.omitted, c.hunks) == (True, [])


def test_very_long_lines_are_shortened() -> None:
    (f,) = changed_files([{"filename": "a.min.js", "patch": "@@ -0,0 +1 @@\n+" + "x" * 5000}], complete=True).files
    assert len(f.hunks[0].lines[0].text) == files_module.MAX_LINE_CHARS


def test_old_line_numbers_follow_removed_and_context_lines() -> None:
    (hunk,) = parse_patch("@@ -5,3 +7,2 @@\n a\n-b\n-c\n+d")
    assert [(ln.kind, ln.old_no, ln.new_no) for ln in hunk.lines] == [
        ("ctx", 5, 7),
        ("del", 6, None),
        ("del", 7, None),
        ("add", None, 8),
    ]
