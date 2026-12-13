"""The dependency map does not need the AI provider: it is built first, from import statements, so
Impact and the merge brief work when there is no key, no quota and no limit left."""

import json
import uuid
from collections.abc import Iterator
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient
from httpx2 import Response
from pydantic import SecretStr
from sqlalchemy import delete, event, func, select, update
from sqlalchemy.orm import Session, sessionmaker

from app.api.ask_flow import citations_out
from app.api.deps import get_llm, get_llm_getter
from app.core.config import Settings, get_settings
from app.db.models import (
    CodeImport,
    GithubInstallation,
    MappedFile,
    RateCounter,
    RepositoryIndex,
)
from app.jobs import tasks
from app.main import app
from app.services.github.client import GitHubClient
from app.services.indexing.graph import load_graph
from app.services.indexing.pipeline import TransientIndexError, run_index
from app.services.indexing.retrieval import Hit
from app.services.job_control import cancel_job
from app.services.llm import LLMNotConfigured, LLMService
from app.services.llm.errors import LLMAuthError, LLMQuotaExhausted, LLMRateLimited
from app.services.qa.answer import Source
from app.services.qa.graph_context import IMPORT_LANGUAGE
from tests.conftest import World
from tests.github_helpers import FakeGitHub
from tests.index_helpers import IndexEnv, make_env

API = "/api/v1"
FILES: dict[str, str | bytes] = {
    "app/main.py": "from app.util import helper\n",
    "app/util.py": "import os\n",
    "README.md": "# docs\n",
    ".env": "GEMINI_API_KEY=AIzaSyA-1234567890abcdefghijklmnopqrstu\n",
}
ALL = {"app/main.py", "app/util.py", "README.md"}
WHY = "AI search is off here. Only the dependency map was built."


@pytest.fixture
def env(
    client: TestClient,
    world: World,
    fake_github: FakeGitHub,
    gh_client: GitHubClient,
    session_factory: sessionmaker[Session],
    gh_settings: Settings,
) -> Iterator[IndexEnv]:
    configured = gh_settings.model_copy(
        update={"gemini_api_key": SecretStr("k"), "gemini_embedding_model": "fake-embed-v1"}
    )
    e = make_env(client, world, fake_github, gh_client, session_factory, configured, FILES)
    app.dependency_overrides[get_settings] = lambda: configured
    app.dependency_overrides[get_llm] = lambda: e.llm
    app.dependency_overrides[get_llm_getter] = lambda: (lambda *_: e.llm)
    yield e


def mapped(env: IndexEnv) -> set[str]:
    with env.factory() as db:
        return set(load_graph(db, env.repo_id).indexed)


def imports(env: IndexEnv) -> set[tuple[str, str]]:
    with env.factory() as db:
        return {(p, s) for p, s in db.execute(select(CodeImport.path, CodeImport.spec))}


def downloads(env: IndexEnv) -> int:
    return sum("/tarball/" in c for c in env.fake.calls)


def no_llm(*_: object) -> LLMService:
    raise AssertionError("the AI provider must not be touched")


def map_only(env: IndexEnv, run_id: uuid.UUID | None = None) -> str:
    return run_index(
        env.factory, env.github, no_llm, env.settings, env.repo_id, run_id or env.request(),
        map_only=WHY,
    )  # fmt: skip


def url(env: IndexEnv, suffix: str) -> str:
    return f"{API}/orgs/{env.world.org_id}/repos/{env.repo_id}/{suffix}"


def post_index(env: IndexEnv) -> Response:
    return env.client.post(url(env, "index"), headers=env.world.owner.headers)


def get(env: IndexEnv, suffix: str) -> dict[str, object]:
    res = env.client.get(url(env, suffix), headers=env.world.owner.headers)
    assert res.status_code == 200, res.text
    body: dict[str, object] = res.json()
    return body


# ---------- the map survives every AI problem ----------


@pytest.mark.parametrize(
    "problem", [LLMQuotaExhausted("spent"), LLMRateLimited("slow"), LLMAuthError("bad key")]
)
def test_an_ai_failure_leaves_a_complete_map(env: IndexEnv, problem: Exception) -> None:
    env.embedder.fail_with = problem
    assert env.run() == "failed"
    assert mapped(env) == ALL
    assert imports(env) == {("app/main.py", "app.util"), ("app/util.py", "os")}
    row = env.index()
    assert (row.map_commit_sha, row.files_mapped) == ("a" * 40, 3)
    assert row.mapped_at is not None
    assert row.commit_sha is None  # AI search is not there, and nothing says it is


def test_a_missing_key_leaves_a_complete_map(env: IndexEnv) -> None:
    def missing(*_: object) -> LLMService:
        raise LLMNotConfigured(["GEMINI_API_KEY"])

    outcome = run_index(
        env.factory, env.github, missing, env.settings, env.repo_id, env.request()
    )
    assert outcome == "failed" and mapped(env) == ALL


def test_too_much_code_for_ai_search_still_gets_a_map(env: IndexEnv) -> None:
    tight = env.settings.model_copy(update={"index_max_chunks": 1})
    assert env.run(settings=tight) == "failed"
    assert mapped(env) == ALL


def test_a_failed_download_keeps_the_map_there_was(env: IndexEnv) -> None:
    env.run()
    env.set_head("b")
    env.files["app/new.py"] = "import json\n"
    env.fake.fail["tarball"] = (502, {})
    assert env.run() == "failed"
    assert mapped(env) == ALL and env.index().map_commit_sha == "a" * 40


def test_a_stop_while_saving_keeps_the_whole_old_map(env: IndexEnv) -> None:
    """The old map is swapped for the new one in one step: never half of either."""
    env.run()
    env.set_head("b")
    env.files["app/main.py"] = "import json\n"
    del env.files["app/util.py"]

    def stop(_c: object, _cur: object, statement: str, *_: object) -> None:
        if statement.startswith("INSERT INTO mapped_files"):
            raise RuntimeError("stopped")

    engine = env.factory.kw["bind"]
    event.listen(engine, "before_cursor_execute", stop)
    try:
        assert env.run() == "failed"
    finally:
        event.remove(engine, "before_cursor_execute", stop)
    assert mapped(env) == ALL
    assert imports(env) == {("app/main.py", "app.util"), ("app/util.py", "os")}


def test_a_cancel_during_the_download_keeps_the_old_map(
    env: IndexEnv, monkeypatch: pytest.MonkeyPatch
) -> None:
    env.run()
    env.set_head("b")
    env.files["app/new.py"] = "import json\n"
    real = env.github.installation_archive

    def cancelled_meanwhile(*args: object, **kwargs: object) -> object:
        with env.factory() as db:
            cancel_job(db, RepositoryIndex, RepositoryIndex.repo_id, env.repo_id)
            db.commit()
        return real(*args, **kwargs)  # type: ignore[arg-type]

    monkeypatch.setattr(env.github, "installation_archive", cancelled_meanwhile)
    assert env.run() == "cancelled"
    assert mapped(env) == ALL


# ---------- retries ----------


def test_an_automatic_retry_does_not_build_the_map_again(env: IndexEnv) -> None:
    run_id = env.request()
    env.embedder.fail_with = LLMRateLimited("slow")
    with pytest.raises(TransientIndexError):
        env.run(run_id, final_attempt=False)
    built, before = env.index().mapped_at, downloads(env)
    env.embedder.fail_with = None
    assert env.run(run_id) == "ready"
    assert env.index().mapped_at == built
    assert downloads(env) == before + 1  # once for the embeddings, not again for the map


def test_a_retry_after_the_branch_moved_builds_the_map_again(env: IndexEnv) -> None:
    run_id = env.request()
    env.embedder.fail_with = LLMRateLimited("slow")
    with pytest.raises(TransientIndexError):
        env.run(run_id, final_attempt=False)
    env.embedder.fail_with = None
    env.set_head("b")
    env.files["app/new.py"] = "import json\n"
    assert env.run(run_id) == "ready"
    assert "app/new.py" in mapped(env) and env.index().map_commit_sha == "b" * 40


def test_asking_again_rebuilds_the_map_even_at_the_same_commit(env: IndexEnv) -> None:
    env.run()
    with env.factory() as db:
        db.execute(delete(CodeImport))
        db.execute(delete(MappedFile))
        db.commit()
    sent = len(env.embedder.texts)
    assert env.run() == "ready"
    assert mapped(env) == ALL and imports(env)
    assert len(env.embedder.texts) == sent  # nothing was embedded again


# ---------- a map on its own ----------


def test_a_map_only_run_never_touches_the_ai_provider(env: IndexEnv) -> None:
    assert map_only(env) == "mapped"
    row = env.index()
    assert (row.status, row.error) == ("mapped", WHY)
    assert mapped(env) == ALL and env.chunks() == []
    assert row.commit_sha is None and row.chunks_total == 0


def test_a_map_only_run_keeps_the_ai_index_there_was(env: IndexEnv) -> None:
    env.run()
    chunks = [(c.id, c.path) for c in env.chunks()]
    env.set_head("b")
    env.files["app/new.py"] = "import json\n"
    assert map_only(env) == "mapped"
    row = env.index()
    assert (row.commit_sha, row.map_commit_sha) == ("a" * 40, "b" * 40)
    assert [(c.id, c.path) for c in env.chunks()] == chunks
    assert "app/new.py" in mapped(env)
    assert get(env, "index")["searchable"] is True


def test_a_map_can_be_followed_by_a_full_index(env: IndexEnv) -> None:
    map_only(env)
    assert env.run() == "ready" and env.chunks()


def test_a_map_only_run_of_an_empty_repository_clears_the_map(env: IndexEnv) -> None:
    map_only(env)
    env.fake.data["octo-org/api"]["empty"] = True
    assert map_only(env) == "mapped"
    row = env.index()
    assert mapped(env) == set() and row.map_commit_sha is None and row.files_mapped == 0


def test_the_queued_message_carries_map_only_and_old_messages_still_load(
    env: IndexEnv, monkeypatch: pytest.MonkeyPatch
) -> None:
    seen: list[object] = []

    def fake_run(*_: object, **kwargs: object) -> str:
        seen.append(kwargs["map_only"])
        return "mapped"

    monkeypatch.setattr(tasks, "run_index", fake_run)
    monkeypatch.setattr(tasks, "resources", Mock())
    ids = (str(env.repo_id), str(uuid.uuid4()))
    tasks.index_repository.apply(args=ids)  # queued by the version before this one
    tasks.index_repository.apply(args=(*ids, WHY))
    assert seen == [None, WHY]


# ---------- the API ----------


def test_a_server_without_ai_builds_the_map(env: IndexEnv, gh_settings: Settings) -> None:
    app.dependency_overrides[get_settings] = lambda: gh_settings  # no embedding settings
    app.dependency_overrides[get_llm_getter] = lambda: no_llm
    assert post_index(env).status_code == 202
    body = get(env, "index")
    assert body["status"] == "mapped" and body["searchable"] is False
    assert body["mapped_files"] == 3 and body["map_commit_sha"] == "a" * 40
    assert body["mapped_at"] is not None and body["indexed_at"] is None
    note = str(body["error"])
    assert "isn't set up" in note and "dependency map" in note
    assert "GEMINI" not in json.dumps(body)  # setting names are for the server's log


def test_a_used_up_daily_limit_still_builds_the_map(env: IndexEnv) -> None:
    capped = env.settings.model_copy(
        update={"index_rate_limit_per_minute": 100, "ai_org_daily_request_limit": 1}
    )
    app.dependency_overrides[get_settings] = lambda: capped
    assert post_index(env).status_code == 202
    assert get(env, "index")["status"] == "ready"
    calls = env.embedder.calls
    env.set_head("b")
    env.files["app/new.py"] = "import json\n"
    assert post_index(env).status_code == 202
    body = get(env, "index")
    assert body["status"] == "mapped" and "midnight UTC" in str(body["error"])
    assert body["searchable"] is True  # the earlier AI index is still there
    assert env.embedder.calls == calls and "app/new.py" in mapped(env)


def test_a_map_only_index_takes_no_ai_slot_but_is_still_rate_limited(
    env: IndexEnv, gh_settings: Settings
) -> None:
    plain = gh_settings.model_copy(
        update={"index_rate_limit_per_minute": 1, "ai_org_daily_request_limit": 5}
    )
    app.dependency_overrides[get_settings] = lambda: plain
    assert post_index(env).status_code == 202
    assert post_index(env).status_code == 429
    with env.factory() as db:
        key = f"org:{env.world.org_id}:ai-requests"
        assert db.scalar(select(func.count()).where(RateCounter.key == key)) == 0


def test_the_graph_is_shown_as_ready_with_the_maps_commit_when_ai_failed(env: IndexEnv) -> None:
    env.embedder.fail_with = LLMQuotaExhausted("spent")
    env.run()
    body = get(env, "graph")
    assert (body["index_status"], body["commit_sha"]) == ("ready", "a" * 40)
    assert body["indexed_files"] == 3 and body["internal_links"] == 1
    assert get(env, "graph/file?path=app/util.py")["commit_sha"] == "a" * 40
    assert get(env, "index")["status"] == "failed"


def test_an_index_from_before_the_map_existed_keeps_its_own_status(env: IndexEnv) -> None:
    """After the upgrade a failed index has some of its files in the map, but nobody knows
    whether all: it must not be called complete until it is built again."""
    env.run()
    with env.factory() as db:
        db.execute(update(RepositoryIndex).values(status="failed", mapped_at=None))
        db.commit()
    assert get(env, "graph")["index_status"] == "failed"


def test_an_import_statement_is_cited_at_the_maps_commit(env: IndexEnv) -> None:
    """The map can be newer than the AI index; each source links to the lines it quotes."""
    env.run()
    env.set_head("b")
    env.files["app/new.py"] = "from app.util import helper\n"
    map_only(env)

    def source(n: int, path: str, language: str) -> Source:
        hit = Hit(
            repo_id=env.repo_id, repository="octo-org/api", path=path, start_line=1, end_line=1,
            symbol=None, language=language, content="x", score=1.0,
        )  # fmt: skip
        return Source(n, hit)

    cited = [
        source(1, "app/util.py", "python"),
        source(2, "app/util.py", IMPORT_LANGUAGE),
        source(3, "app/new.py", IMPORT_LANGUAGE),
    ]
    with env.factory() as db:
        org_id = db.scalar(select(GithubInstallation.org_id))
        assert org_id is not None
        out = citations_out(db, org_id, cited)
        assert [c.commit_sha for c in out] == ["a" * 40, "b" * 40, "b" * 40]
        # another organization learns nothing
        assert [c.commit_sha for c in citations_out(db, uuid.uuid4(), cited)] == [None] * 3
