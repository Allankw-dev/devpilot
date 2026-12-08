"""The dependency graph through the indexing pipeline and the API."""

import uuid
from collections.abc import Callable

import pytest
from fastapi.testclient import TestClient
from httpx2 import Response
from sqlalchemy import select, update
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.db.models import CodeImport, IndexedFile
from app.services.github.client import GitHubClient
from app.services.indexing.relationships import RELATIONS_VERSION
from tests.conftest import Person, World
from tests.github_helpers import FakeGitHub
from tests.index_helpers import IndexEnv, make_env

API = "/api/v1"
PersonFactory = Callable[[str], Person]

FILES: dict[str, str | bytes] = {
    "app/__init__.py": "# the app package\n",
    "app/main.py": "from app import models\nfrom app.util import helper\nimport fastapi\n",
    "app/models.py": "from app.util import helper\n",
    "app/util.py": "import os\n\ndef helper():\n    return os.getcwd()\n",
    "web/lib/api.ts": "import { z } from 'zod';\nexport const api = z;\n",
    "web/components/Page.tsx": "import { api } from '../lib/api';\nimport React from 'react';\n",
    "README.md": "# docs\n\nimport nothing from here\n",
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
    return make_env(client, world, fake_github, gh_client, session_factory, gh_settings, FILES)


def imports(env: IndexEnv) -> list[tuple[str, str, int]]:
    with env.factory() as db:
        rows = db.execute(
            select(CodeImport.path, CodeImport.spec, CodeImport.line).order_by(
                CodeImport.path, CodeImport.line, CodeImport.spec
            )
        )
        return [(path, spec, line) for path, spec, line in rows]


def graph_url(e: IndexEnv, suffix: str = "") -> str:
    return f"{API}/orgs/{e.world.org_id}/repos/{e.repo_id}/graph{suffix}"


def get(e: IndexEnv, suffix: str = "", who: Person | None = None, **params: str) -> Response:
    headers = (who or e.world.owner).headers
    return e.client.get(graph_url(e, suffix), params=params, headers=headers)


# ---------- storing imports while indexing ----------


def test_indexing_stores_imports_for_supported_languages_only(env: IndexEnv) -> None:
    assert env.run() == "ready"
    assert imports(env) == [
        ("app/main.py", "app", 1),
        ("app/main.py", "app.util", 2),
        ("app/main.py", "fastapi", 3),
        ("app/models.py", "app.util", 1),
        ("app/util.py", "os", 1),
        ("web/components/Page.tsx", "../lib/api", 1),
        ("web/components/Page.tsx", "react", 2),
        ("web/lib/api.ts", "zod", 1),
    ]  # nothing from README.md, which merely mentions "import"
    assert {f.relations_version for f in env.stored_files().values()} == {RELATIONS_VERSION}


def test_only_import_text_is_stored_never_code(env: IndexEnv) -> None:
    env.files["app/secret_user.py"] = (
        "import os\nTOKEN = 'AIzaSyA-1234567890abcdefghijklmnopqrstu'\n"
        "from app.util import helper\n"
    )
    env.run()
    with env.factory() as db:
        rows = db.execute(select(CodeImport.spec, CodeImport.names)).all()
    assert all("AIza" not in (spec or "") + (names or "") for spec, names in rows)


def test_a_changed_file_replaces_its_imports_and_a_removed_file_drops_them(env: IndexEnv) -> None:
    env.set_head("a")
    env.run()
    env.set_head("b")
    env.files["app/util.py"] = "import sys\nimport json\n"
    del env.files["web/lib/api.ts"]
    env.run()
    rows = imports(env)
    assert ("app/util.py", "os", 1) not in rows
    assert ("app/util.py", "sys", 1) in rows and ("app/util.py", "json", 2) in rows
    assert not [r for r in rows if r[0] == "web/lib/api.ts"]


def test_unchanged_files_are_not_embedded_again_and_keep_their_imports(env: IndexEnv) -> None:
    env.set_head("a")
    env.run()
    before = imports(env)
    sent = len(env.embedder.texts)
    env.set_head("b")
    env.run()
    assert imports(env) == before
    assert len(env.embedder.texts) == sent  # nothing was embedded again


def test_an_index_made_before_the_graph_existed_gets_its_imports_without_re_embedding(
    env: IndexEnv,
) -> None:
    env.set_head("a")
    env.run()
    expected = imports(env)
    with env.factory() as db:  # what an old index looks like: no imports, version never set
        db.query(CodeImport).delete()
        db.execute(update(IndexedFile).values(relations_version=0))
        db.commit()
    assert imports(env) == []
    chunks_before = [(c.id, c.path) for c in env.chunks()]

    env.set_head("b")
    assert env.run() == "ready"

    assert imports(env) == expected
    assert [(c.id, c.path) for c in env.chunks()] == chunks_before  # nothing re-chunked or re-embedded
    assert {f.relations_version for f in env.stored_files().values()} == {RELATIONS_VERSION}


# ---------- the API ----------


def test_summary_describes_the_repository(env: IndexEnv) -> None:
    env.set_head("c")
    env.run()
    body = get(env).json()
    assert body["index_status"] == "ready" and body["commit_sha"] == "c" * 40
    assert body["indexed_files"] == 7 and body["analyzed_files"] == 6  # README is not read
    assert body["languages"] == ["javascript", "python", "typescript"]
    # main -> models and util;  models -> util;  Page.tsx -> api.ts.  `from app import models`
    # points at models.py only, because `models` is a module and nothing else is imported.
    assert body["internal_links"] == 4
    assert body["unresolved_links"] == 0
    assert body["hotspots"][0] == {"path": "app/util.py", "imported_by": 2}
    names = {e["name"]: e["files"] for e in body["external"]}
    assert names == {"fastapi": 1, "os": 1, "react": 1, "zod": 1}
    assert body["cycle_count"] == 0 and body["cycles"] == []


def test_file_view_shows_imports_importers_and_impact(env: IndexEnv) -> None:
    env.run()
    util = get(env, "/file", path="app/util.py").json()
    assert util["analyzed"] is True and util["language"] == "python"
    assert util["imports"] == [{"spec": "os", "line": 1, "kind": "external", "path": None}]
    assert util["imported_by"] == [
        {"path": "app/main.py", "line": 2},
        {"path": "app/models.py", "line": 1},
    ]
    assert util["impact"]["direct"] == 2 and util["impact"]["total"] == 2

    main = get(env, "/file", path="app/main.py").json()
    assert {"spec": "app.util", "line": 2, "kind": "internal", "path": "app/util.py"} in main["imports"]
    assert {"spec": "fastapi", "line": 3, "kind": "external", "path": None} in main["imports"]

    api = get(env, "/file", path="web/lib/api.ts").json()
    assert api["imported_by"] == [{"path": "web/components/Page.tsx", "line": 1}]
    assert api["impact"]["files"] == [{"path": "web/components/Page.tsx", "depth": 1}]


def test_a_file_in_an_unread_language_says_so_instead_of_claiming_no_imports(env: IndexEnv) -> None:
    env.run()
    readme = get(env, "/file", path="README.md").json()
    assert readme["analyzed"] is False
    assert readme["imports"] == [] and readme["impact"]["total"] == 0


def test_import_cycles_are_reported(env: IndexEnv) -> None:
    env.files["app/a.py"] = "from app import b\n"
    env.files["app/b.py"] = "from app import a\n"
    env.run()
    body = get(env).json()
    assert body["cycle_count"] == 1
    assert body["cycles"][0]["files"] == ["app/a.py", "app/b.py"]
    assert body["cycles"][0]["size"] == 2 and body["cycles"][0]["truncated"] is False


def test_unknown_file_is_404_and_bad_paths_are_rejected(env: IndexEnv) -> None:
    env.run()
    assert get(env, "/file", path="nope.py").status_code == 404
    assert get(env, "/file").status_code == 422
    assert get(env, "/file", path="").status_code == 422
    assert get(env, "/file", path="x" * 501).status_code == 422


def test_before_indexing_the_graph_is_empty_not_an_error(env: IndexEnv) -> None:
    body = get(env).json()
    assert body["index_status"] == "none" and body["indexed_files"] == 0
    assert body["hotspots"] == [] and body["cycle_count"] == 0
    assert get(env, "/file", path="app/main.py").status_code == 404


def test_viewers_may_read_the_graph_and_outsiders_get_404(env: IndexEnv, person: PersonFactory) -> None:
    env.run()
    viewer = person("viewer@example.com")
    res = env.client.post(
        f"{API}/orgs/{env.world.org_id}/members",
        json={"email": viewer.email, "role": "viewer"},
        headers=env.world.owner.headers,
    )
    assert res.status_code in (200, 201)
    assert get(env, who=viewer).status_code == 200
    assert get(env, "/file", who=viewer, path="app/util.py").status_code == 200

    mallory = person("mallory@example.com")
    assert get(env, who=mallory).status_code == 404
    own = env.client.post(f"{API}/orgs", json={"name": "Evil Corp"}, headers=mallory.headers).json()
    cross = f"{API}/orgs/{own['id']}/repos/{env.repo_id}/graph"
    assert env.client.get(cross, headers=mallory.headers).status_code == 404
    assert env.client.get(cross + "/file", params={"path": "app/util.py"}, headers=mallory.headers).status_code == 404
    assert env.client.get(graph_url(env)).status_code == 401


def test_unknown_repository_is_404(env: IndexEnv) -> None:
    missing = f"{API}/orgs/{env.world.org_id}/repos/{uuid.uuid4()}/graph"
    assert env.client.get(missing, headers=env.world.owner.headers).status_code == 404
