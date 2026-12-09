"""The file browser: `GET /orgs/{org_id}/repos/{repo_id}/tree` and `/file`."""

import uuid
from collections.abc import Callable
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import update
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.db.models import AuditLog, GithubInstallation
from app.services.github import browse
from app.services.github.browse import BadRef, check_ref
from app.services.github.client import GitHubClient
from app.services.indexing.filters import is_secret_name
from tests.conftest import Person, World
from tests.github_helpers import FakeGitHub
from tests.index_helpers import REPO, IndexEnv, make_env

API = "/api/v1"
SHA = "a" * 40  # the fake repository's head commit
TOKEN = "ghp_" + "a1B2c3D4e5" * 4  # looks like a GitHub token
PersonFactory = Callable[[str], Person]

FILES: dict[str, str | bytes] = {
    "README.md": "# Project\n",
    "app/auth.py": "def login(user):\n    return check(user)\n",
    "app/config.py": f"NAME = 'x'\nTOKEN = '{TOKEN}'\nDEBUG = False\n",
    "app/deploy key.pem": "-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----\n",
    ".env": "SECRET=1\n",
    ".env.example": "SECRET=\n",
    "logo.png": b"\x89PNG\r\n\x1a\n\x00\x00binary",
    "src/key_inline.txt": "start\n-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\nBBBB\n-----END OPENSSH PRIVATE KEY-----\nend\n",
}


@pytest.fixture
def env(
    client: TestClient,
    world: World,
    fake_github: FakeGitHub,
    gh_client: GitHubClient,
    session_factory: sessionmaker[Session],
    gh_settings: Settings,
) -> IndexEnv:
    return make_env(client, world, fake_github, gh_client, session_factory, gh_settings, dict(FILES))


def tree(e: IndexEnv, who: Person | None = None, org: Any = None, **params: str) -> Any:
    return e.client.get(
        f"{API}/orgs/{org or e.world.org_id}/repos/{e.repo_id}/tree",
        params=params,
        headers=(who or e.world.owner).headers,
    )


def file(e: IndexEnv, path: str, who: Person | None = None, **params: str) -> Any:
    return e.client.get(
        f"{API}/orgs/{e.world.org_id}/repos/{e.repo_id}/file",
        params={"path": path, **params},
        headers=(who or e.world.owner).headers,
    )


def add_member(e: IndexEnv, person: PersonFactory, role: str) -> Person:
    who = person(f"{role}@example.com")
    res = e.client.post(
        f"{API}/orgs/{e.world.org_id}/members",
        json={"email": who.email, "role": role},
        headers=e.world.owner.headers,
    )
    assert res.status_code in (200, 201), res.text
    return who


# ---------- the tree ----------


def test_the_tree_lists_files_and_folders_and_marks_credential_files(env: IndexEnv) -> None:
    res = tree(env)
    assert res.status_code == 200, res.text
    body = res.json()
    assert (body["ref"], body["default_branch"], body["truncated"]) == ("main", "main", False)
    entries = {e["path"]: e for e in body["entries"]}
    assert entries["app"]["type"] == "dir" and entries["app/auth.py"]["type"] == "file"
    assert entries["app/auth.py"]["size"] == len(FILES["app/auth.py"])
    assert entries[".env"]["secret"] and entries["app/deploy key.pem"]["secret"]
    assert not entries[".env.example"]["secret"] and not entries["app/auth.py"]["secret"]
    assert [e["path"] for e in body["entries"]] == sorted(entries)


def test_the_tree_can_be_read_at_an_exact_commit_but_not_at_any_ref(env: IndexEnv) -> None:
    assert tree(env, ref=SHA).json()["ref"] == SHA
    res = tree(env, ref="some-branch")
    assert res.status_code == 400 and "default branch or a full commit" in res.json()["detail"]


def test_submodules_and_odd_paths_are_handled(env: IndexEnv) -> None:
    env.fake.data[REPO]["extra_tree"] = [
        {"path": "vendor/lib", "type": "commit"},
        {"path": "../escape", "type": "blob", "size": 1},
    ]
    env.fake.data[REPO]["tree_truncated"] = True
    body = tree(env).json()
    entries = {e["path"]: e["type"] for e in body["entries"]}
    assert entries["vendor/lib"] == "submodule" and "../escape" not in entries
    assert body["truncated"] is True


# ---------- one file ----------


def test_a_file_comes_back_as_text_with_a_github_link(env: IndexEnv) -> None:
    res = file(env, "app/auth.py")
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["content"] == "def login(user):\n    return check(user)"
    assert (body["lines"], body["language"], body["not_shown"], body["withheld_lines"]) == (
        2, "python", None, 0,
    )  # fmt: skip
    assert body["html_url"] == f"https://github.com/{REPO}/blob/main/app/auth.py"


def test_credential_lines_are_withheld_and_key_blocks_hidden_whole(env: IndexEnv) -> None:
    body = file(env, "app/config.py").json()
    assert TOKEN not in body["content"] and body["withheld_lines"] == 1
    assert body["content"].split("\n") == [
        "NAME = 'x'",
        "[line withheld: looked like a credential]",
        "DEBUG = False",
    ]
    inline = file(env, "src/key_inline.txt").json()
    assert "AAAA" not in inline["content"] and inline["withheld_lines"] == 4
    assert inline["content"].startswith("start\n") and inline["content"].endswith("\nend")


@pytest.mark.parametrize("path", [".env", "app/deploy key.pem"])
def test_credential_files_are_never_read_from_github(env: IndexEnv, path: str) -> None:
    env.fake.calls.clear()
    body = file(env, path).json()
    assert (body["content"], body["not_shown"]) == (None, "secret_file")
    assert not [c for c in env.fake.calls if "/contents/" in c]


def test_binary_and_very_large_files_are_not_shown(env: IndexEnv) -> None:
    assert file(env, "logo.png").json()["not_shown"] == "binary"
    env.fake.data[REPO]["files"]["big.txt"] = "x\n" * 600_000  # over GitHub's 1 MB: no content
    big = file(env, "big.txt").json()
    assert (big["not_shown"], big["content"]) == ("too_large", None)


def test_long_files_are_cut(env: IndexEnv, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(browse, "MAX_VIEW_LINES", 3)
    env.fake.data[REPO]["files"]["long.py"] = "\n".join(f"x{i} = {i}" for i in range(10))
    body = file(env, "long.py").json()
    assert (body["lines"], body["truncated"]) == (3, True)


def test_paths_with_spaces_work_and_folders_or_bad_paths_are_refused(env: IndexEnv) -> None:
    env.fake.data[REPO]["files"]["docs/user guide.md"] = "Hello\n"
    assert file(env, "docs/user guide.md").json()["content"] == "Hello"
    assert file(env, "app").status_code == 400  # a folder
    assert file(env, "../etc/passwd").status_code == 400
    assert file(env, "missing.py").status_code == 404


def test_browsing_only_reads_github_and_records_nothing(env: IndexEnv) -> None:
    env.fake.calls.clear()
    tree(env)
    file(env, "app/auth.py")
    api_calls = [c for c in env.fake.calls if not c.endswith("/access_tokens")]
    assert api_calls and all(c.startswith("GET ") for c in api_calls)
    with env.factory() as db:
        assert db.query(AuditLog).filter(AuditLog.action.like("repository.%file%")).count() == 0


# ---------- who may browse ----------


def test_viewers_cannot_browse_and_other_organizations_get_404(
    env: IndexEnv, person: PersonFactory
) -> None:
    viewer = add_member(env, person, "viewer")
    assert tree(env, who=viewer).status_code == 403
    assert file(env, "app/auth.py", who=viewer).status_code == 403
    member = add_member(env, person, "member")
    assert tree(env, who=member).status_code == 200

    stranger = person("stranger@example.com")
    other = env.client.post(f"{API}/orgs", json={"name": "Other"}, headers=stranger.headers)
    assert tree(env, who=stranger, org=other.json()["id"]).status_code == 404


def test_an_unknown_repository_is_404(env: IndexEnv) -> None:
    res = env.client.get(
        f"{API}/orgs/{env.world.org_id}/repos/{uuid.uuid4()}/tree",
        headers=env.world.owner.headers,
    )
    assert res.status_code == 404


def test_a_suspended_installation_is_refused_without_calling_github(env: IndexEnv) -> None:
    with env.factory() as db:
        db.execute(update(GithubInstallation).values(suspended_at=GithubInstallation.created_at))
        db.commit()
    env.fake.calls.clear()
    assert tree(env).status_code == 409
    assert not [c for c in env.fake.calls if "/git/trees/" in c]


def test_github_errors_are_clear(env: IndexEnv) -> None:
    env.fake.fail["/git/trees/"] = (500, {})
    assert tree(env).status_code == 502


# ---------- the pieces ----------


def test_check_ref_allows_only_the_default_branch_or_a_commit() -> None:
    assert check_ref(None, "main") == "main" and check_ref(SHA, "main") == SHA
    for bad in ("dev", "A" * 40, "a" * 39, "main/../x"):
        with pytest.raises(BadRef):
            check_ref(bad, "main")
    with pytest.raises(BadRef):
        check_ref(None, None)


def test_secret_names_match_the_indexer() -> None:
    assert is_secret_name("deploy/.env.production") and is_secret_name("id_rsa")
    assert not is_secret_name(".env.example") and not is_secret_name("app/env.py")
