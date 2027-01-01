"""Reading imports and working out which file each one points at (no database needed)."""

import pytest

from app.services.indexing.graph import (
    Link,
    LinkKind,
    RepoGraph,
    external_name,
    external_packages,
    hotspots,
    impact_of,
    import_cycles,
    resolve_import,
)
from app.services.indexing.relationships import (
    MAX_IMPORTS_PER_FILE,
    RawImport,
    extract_imports,
    names_column,
)

# ---------- Python ----------


def test_python_imports_with_lines_names_and_lazy_imports() -> None:
    source = (
        "import os, app.db.models as m\n"
        "from . import x\n"
        "from .utils import a, b\n"
        "from ..core import *\n"
        "def f():\n"
        "    import lazy.mod\n"
    )
    assert extract_imports(source, "python") == [
        RawImport("os", 1),
        RawImport("app.db.models", 1),
        RawImport(".", 2, ("x",)),
        RawImport(".utils", 3, ("a", "b")),
        RawImport("..core", 4),  # `*` is not a name
        RawImport("lazy.mod", 6),
    ]


@pytest.mark.parametrize("text", ["def broken(:\n", "x = (\n", "\x0c" * 3 + "import\n", "(" * 5000])
def test_python_that_does_not_parse_gives_no_imports_and_no_error(text: str) -> None:
    assert extract_imports(text, "python") == []


def test_python_imports_in_a_string_or_comment_are_not_imports() -> None:
    source = '# import fake\nx = "import nope"\n"""\nfrom docs import example\n"""\n'
    assert extract_imports(source, "python") == []


# ---------- JavaScript and TypeScript ----------

JS = """\
// import fake from "nope"
import a from "./a";
import type { T } from '../t'
import {
  x,
  y,
} from "@/lib/z";
/* import also from "nope2"
   still a comment */
const u = "http://example.com//path";
export * from "./reexp";
export { q } from "./q";
const r = require("pkg");
const d = await import("./lazy");
import "./side-effect";
export const msg = "hello";
export default function fromCache() { return 'x'; }
"""


def test_js_imports_forms_lines_and_comments() -> None:
    got = [(i.spec, i.line) for i in extract_imports(JS, "typescript")]
    assert got == [
        ("./a", 2),
        ("../t", 3),
        ("@/lib/z", 4),  # the line the statement starts on,
        ("./reexp", 11),
        ("./q", 12),
        ("pkg", 13),
        ("./lazy", 14),
        ("./side-effect", 15),
    ]


def test_js_apostrophes_in_jsx_text_do_not_swallow_later_imports() -> None:
    source = "const a = <p>Don't do this</p>;\nimport b from './b';\n"
    assert [i.spec for i in extract_imports(source, "javascript")] == ["./b"]


def test_a_hostile_file_of_export_keywords_is_scanned_quickly() -> None:
    import time

    text = "export " * 40_000
    started = time.perf_counter()
    assert extract_imports(text, "javascript") == []
    assert time.perf_counter() - started < 2


def test_keywords_far_from_their_string_are_scanned_quickly_and_still_found() -> None:
    import time

    # Every block: hundreds of keywords whose nearest quote is far away, then one real import.
    text = ("export " * 285 + "'./x'\n") * 140
    started = time.perf_counter()
    found = extract_imports(text, "javascript")
    assert time.perf_counter() - started < 2
    assert [(i.spec, i.line) for i in found] == [("./x", n) for n in range(1, 141)]


def test_unsupported_languages_and_the_cap() -> None:
    assert extract_imports("import foo", "go") == []
    assert extract_imports("import foo", None) == []
    many = "\n".join(f"import m{i}" for i in range(MAX_IMPORTS_PER_FILE + 50))
    assert len(extract_imports(many, "python")) == MAX_IMPORTS_PER_FILE


def test_names_column_fits_its_limit() -> None:
    assert names_column(()) is None
    assert names_column(("a", "b")) == "a,b"
    long = tuple(f"name_{i:04d}" for i in range(200))
    cut = names_column(long)
    assert cut is not None and len(cut) <= 500 and cut.split(",")[0] == "name_0000"


# ---------- resolving ----------

PATHS = frozenset(
    {
        "apps/api/app/__init__.py",
        "apps/api/app/main.py",
        "apps/api/app/db/__init__.py",
        "apps/api/app/db/models.py",
        "apps/api/app/db/session.py",
        "apps/api/app/services/__init__.py",
        "apps/api/app/services/users.py",
        "utils/json.py",
        "apps/web/lib/api.ts",
        "apps/web/lib/store/index.ts",
        "apps/web/components/Button.tsx",
        "apps/web/components/page.tsx",
        "apps/web/src/legacy/old.ts",
        "apps/web/lib/old.ts",
    }
)


def resolve(
    source: str, language: str, spec: str, names: str | None = None
) -> tuple[list[str], LinkKind]:
    return resolve_import(source, language, spec, names, PATHS)


def test_python_absolute_import_is_found_from_a_package_root_above_the_file() -> None:
    src = "apps/api/app/services/users.py"
    assert resolve(src, "python", "app.db.session") == (["apps/api/app/db/session.py"], "internal")
    assert resolve(src, "python", "app.db") == (["apps/api/app/db/__init__.py"], "internal")


def test_python_from_package_import_module_points_at_the_module() -> None:
    src = "apps/api/app/main.py"
    # `models` is a module: depends on models.py, not only on the package file
    assert resolve(src, "python", "app.db", "models") == (["apps/api/app/db/models.py"], "internal")
    # `Base` is not a module, so it must come from the package file; both are real dependencies
    assert resolve(src, "python", "app.db", "models,Base") == (
        ["apps/api/app/db/__init__.py", "apps/api/app/db/models.py"],
        "internal",
    )


def test_python_relative_imports() -> None:
    src = "apps/api/app/services/users.py"
    assert resolve(src, "python", ".", "users") == (["apps/api/app/services/users.py"], "internal")
    assert resolve(src, "python", "..db.models") == (["apps/api/app/db/models.py"], "internal")
    assert resolve(src, "python", "..nothing") == ([], "unresolved")


def test_python_standard_library_is_not_matched_to_a_file_that_happens_to_share_its_name() -> None:
    # utils/json.py exists, but `import json` from the api app must not point at it.
    assert resolve("apps/api/app/main.py", "python", "json") == ([], "external")
    assert resolve("apps/api/app/main.py", "python", "fastapi.routing") == ([], "external")


@pytest.mark.parametrize(
    ("source", "spec"),
    [
        ("app/main.py", "app.gone"),  # deleted, or not indexed
        ("app/main.py", "app.db.gone"),
        ("tests/test_x.py", "app.gone"),
        ("lib/tests/test_x.py", "shop.gone"),  # the package is under lib/src
    ],
)
def test_a_missing_file_of_the_repositorys_own_python_package_is_not_an_outside_package(
    source: str, spec: str
) -> None:
    paths = frozenset(
        {
            "app/__init__.py", "app/main.py", "app/db/__init__.py", "tests/test_x.py",
            "lib/src/shop/__init__.py", "lib/tests/test_x.py",
        }
    )  # fmt: skip
    assert resolve_import(source, "python", spec, None, paths) == ([], "unresolved")


@pytest.mark.parametrize(
    ("source", "spec"),
    [
        # A folder of scripts that shares its name with the package they use.
        ("alembic/versions/0001_first.py", "alembic.op"),
        # Inside the package app, `celery` means the real one: app/celery is `app.celery`.
        ("app/celery/tasks.py", "celery.schedules"),
        ("app/main.py", "celery.schedules"),
        ("app/main.py", "fastapi.routing"),
    ],
)
def test_an_outside_package_with_the_name_of_a_folder_stays_an_outside_package(
    source: str, spec: str
) -> None:
    paths = frozenset(
        {
            "alembic/env.py", "alembic/versions/0001_first.py",
            "app/__init__.py", "app/main.py", "app/celery/__init__.py", "app/celery/tasks.py",
        }
    )  # fmt: skip
    assert resolve_import(source, "python", spec, None, paths) == ([], "external")


def test_the_standard_library_is_not_a_file_of_the_same_name_in_the_package() -> None:
    paths = frozenset(
        {"src/flask/__init__.py", "src/flask/app.py", "src/flask/typing.py", "src/flask/json/__init__.py"}
    )  # fmt: skip
    src = "src/flask/app.py"
    assert resolve_import(src, "python", "typing", "Any", paths) == ([], "external")
    assert resolve_import(src, "python", "json", None, paths) == ([], "external")
    # By their full or relative names they are the package's own files.
    own = (["src/flask/typing.py"], "internal")
    assert resolve_import(src, "python", "flask.typing", None, paths) == own
    assert resolve_import(src, "python", ".typing", None, paths) == own


def test_files_run_as_scripts_still_find_each_other() -> None:
    # `python bot/main.py` puts bot/ on the path, also when it has an __init__.py.
    paths = frozenset({"bot/__init__.py", "bot/main.py", "bot/settings.py", "tools/a.py", "tools/queue.py"})
    assert resolve_import("bot/main.py", "python", "settings", None, paths) == (["bot/settings.py"], "internal")
    assert resolve_import("tools/a.py", "python", "queue", None, paths) == (["tools/queue.py"], "internal")


def test_js_relative_alias_index_and_ts_for_js_specifier() -> None:
    src = "apps/web/components/page.tsx"
    assert resolve(src, "typescript", "./Button") == (["apps/web/components/Button.tsx"], "internal")
    assert resolve(src, "typescript", "../lib/api") == (["apps/web/lib/api.ts"], "internal")
    assert resolve(src, "typescript", "../lib/store") == (["apps/web/lib/store/index.ts"], "internal")
    assert resolve(src, "typescript", "../lib/old.js") == (["apps/web/lib/old.ts"], "internal")
    assert resolve(src, "typescript", "@/lib/api") == (["apps/web/lib/api.ts"], "internal")
    assert resolve(src, "typescript", "@/legacy/old") == (["apps/web/src/legacy/old.ts"], "internal")


def test_js_packages_are_external_and_missing_relative_files_are_unresolved() -> None:
    src = "apps/web/components/page.tsx"
    assert resolve(src, "typescript", "react") == ([], "external")
    assert resolve(src, "typescript", "@tanstack/react-query") == ([], "external")
    assert resolve(src, "typescript", "./missing") == ([], "unresolved")
    assert resolve(src, "typescript", "../../../../escape") == ([], "unresolved")
    assert resolve(src, "typescript", "@/nope") == ([], "unresolved")


def test_external_names() -> None:
    assert external_name("python", "fastapi.routing") == "fastapi"
    assert external_name("typescript", "next/link") == "next"
    assert external_name("typescript", "@scope/pkg/sub") == "@scope/pkg"
    assert external_name("javascript", "react") == "react"


# ---------- questions about a graph ----------


def graph_of(edges: dict[str, list[str]], external: dict[str, list[str]] | None = None) -> RepoGraph:
    files = set(edges) | {t for ts in edges.values() for t in ts}
    graph = RepoGraph(indexed=frozenset(files), analyzed=frozenset(files))
    for source, targets in edges.items():
        for n, target in enumerate(targets, start=1):
            graph.links.append(Link(source, n, target, target, "internal"))
    for source, specs in (external or {}).items():
        for spec in specs:
            graph.links.append(Link(source, 1, spec, None, "external"))
    for link in graph.links:
        graph.imports_of.setdefault(link.source, []).append(link)
        if link.target:
            graph.importers_of.setdefault(link.target, []).append(link)
    return graph


def test_impact_is_every_importer_nearest_first_and_survives_cycles() -> None:
    graph = graph_of(
        {
            "a.py": ["core.py"],
            "b.py": ["core.py"],
            "c.py": ["a.py"],
            "d.py": ["c.py"],
            "core.py": ["d.py"],  # a cycle back through the importers
        }
    )
    impact = impact_of(graph, "core.py")
    assert impact.direct == 2
    assert [(f.path, f.depth) for f in impact.files] == [
        ("a.py", 1),
        ("b.py", 1),
        ("c.py", 2),
        ("d.py", 3),
    ]
    assert impact.total == 4 and not impact.truncated
    assert impact_of(graph, "d.py").total == 4  # the cycle reaches everyone, but not itself twice


def test_impact_of_a_file_nobody_imports_is_empty_and_the_list_can_be_capped() -> None:
    graph = graph_of({f"f{i}.py": ["lib.py"] for i in range(10)})
    assert impact_of(graph, "f0.py").total == 0
    capped = impact_of(graph, "lib.py", limit=3)
    assert capped.total == 10 and capped.direct == 10 and len(capped.files) == 3 and capped.truncated


def test_hotspots_and_external_packages_count_distinct_files() -> None:
    graph = graph_of(
        {"a.py": ["core.py", "util.py"], "b.py": ["core.py"], "c.py": ["core.py"]},
        {"a.py": ["os", "fastapi.routing"], "b.py": ["os"]},
    )
    assert hotspots(graph) == [("core.py", 3), ("util.py", 1)]
    assert hotspots(graph, limit=1) == [("core.py", 3)]
    # no language lookup is possible for these made-up paths beyond .py: both count as python
    assert external_packages(graph) == [("os", 2), ("fastapi", 1)]


def test_import_cycles_finds_groups_largest_first_and_ignores_chains() -> None:
    graph = graph_of(
        {
            "a.py": ["b.py"],
            "b.py": ["c.py"],
            "c.py": ["a.py", "x.py"],  # a, b, c form a circle; x is only downstream
            "p.py": ["q.py"],
            "q.py": ["p.py"],
            "chain1.py": ["chain2.py"],
            "chain2.py": ["x.py"],
        }
    )
    assert import_cycles(graph) == [["a.py", "b.py", "c.py"], ["p.py", "q.py"]]


def test_import_cycles_on_a_very_long_chain_does_not_overflow_the_stack() -> None:
    n = 5000
    edges = {f"m{i}.py": [f"m{i + 1}.py"] for i in range(n)}
    edges[f"m{n}.py"] = ["m0.py"]
    [cycle] = import_cycles(graph_of(edges))
    assert len(cycle) == n + 1
