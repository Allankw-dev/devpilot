"""The dependency graph of one repository, built from its dependency map.

`relationships.py` stores what each file says it imports. This module decides which indexed file
each import points at and answers questions about the result: what does this file import, who
imports it, what is affected if it changes, which files are the most depended on, and which files
import each other in a circle.

Everything here comes from import statements in the indexed snapshot, so it has the limits of
that: other languages are not read, imports built at run time are invisible, and package aliases
other than `@/` are treated as external. The API says so instead of guessing.

The graph is built when it is asked for, from the tables, not stored: adding or deleting a file
changes what older imports mean, and a stored answer could not stay right without re-reading the
whole repository.
"""

import posixpath
import sys
import uuid
from collections import Counter, deque
from dataclasses import dataclass, field
from typing import Literal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import CodeImport, MappedFile, RepositoryIndex
from app.services.indexing.languages import language_of
from app.services.indexing.relationships import SUPPORTED_LANGUAGES

LinkKind = Literal["internal", "external", "unresolved"]

_JS_EXTENSIONS = (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts")
_JS_TO_TS = {".js": (".ts", ".tsx"), ".jsx": (".tsx",), ".mjs": (".mts",), ".cjs": (".cts",)}
_READ_BATCH = 5000
MAX_CYCLES = 10
MAX_CYCLE_FILES = 20


@dataclass(frozen=True)
class Link:
    source: str  # the importing file
    line: int
    spec: str
    target: str | None  # the file it points at; None unless kind == "internal"
    kind: LinkKind


@dataclass
class RepoGraph:
    indexed: frozenset[str]
    analyzed: frozenset[str]  # indexed files in a language whose imports we read
    links: list[Link] = field(default_factory=list)
    imports_of: dict[str, list[Link]] = field(default_factory=dict)
    importers_of: dict[str, list[Link]] = field(default_factory=dict)


# ---------- finding the file an import points at ----------


def _join(*parts: str) -> str:
    return "/".join(p for p in parts if p)


def _ancestors(path: str) -> list[str]:
    """The directory of `path`, then each directory above it, ending with the repository root ''."""
    out: list[str] = []
    here = posixpath.dirname(path)
    while here:
        out.append(here)
        here = posixpath.dirname(here)
    out.append("")
    return out


def _first(candidates: list[str], paths: frozenset[str]) -> str | None:
    return next((c for c in candidates if c in paths), None)


def _python_targets(
    root: str, parts: list[str], names: list[str], paths: frozenset[str]
) -> list[str]:
    base = _join(root, *parts)
    module_candidates = [f"{base}.py", f"{base}/__init__.py"] if parts else [f"{base}/__init__.py"]
    module = _first(module_candidates, paths)
    submodules: dict[str, str] = {}
    for name in names:  # `from pkg import name`: name may be a module of pkg
        found = _first([f"{_join(base, name)}.py", f"{_join(base, name)}/__init__.py"], paths)
        if found:
            submodules[name] = found
    targets = list(dict.fromkeys(submodules.values()))
    if module and (not names or len(submodules) < len(names)):
        targets.insert(0, module)  # the package file itself defines something that is imported
    return targets


def _resolve_python(
    source: str, spec: str, names: list[str], paths: frozenset[str]
) -> tuple[list[str], LinkKind]:
    level = len(spec) - len(spec.lstrip("."))
    parts = [p for p in spec[level:].split(".") if p]
    if level:
        root = posixpath.dirname(source)
        for _ in range(level - 1):
            root = posixpath.dirname(root)
        targets = _python_targets(root, parts, names, paths)
        return (targets, "internal") if targets else ([], "unresolved")
    # An absolute import is looked up from each directory above the file, nearest first: that is
    # where a package root can be. Matching on a path suffix alone would let `import json`
    # land on any file called json.py anywhere in the repository.
    for root in _ancestors(source):
        for base in (root, _join(root, "src")):
            if parts[0] in sys.stdlib_module_names and _join(base, "__init__.py") in paths:
                continue  # in the package flask, `import typing` is not flask/typing.py
            targets = _python_targets(base, parts, names, paths)
            if targets:
                return targets, "internal"
    return [], "unresolved" if _own_package(source, parts[0], paths) else "external"


def _own_package(source: str, name: str, paths: frozenset[str]) -> bool:
    """Whether `import name...` from `source` means a package of this repository. A folder alone
    isn't enough (`alembic/` often holds only scripts), and a package inside another one goes by
    its full name: in the package `app`, `import celery` is not `app/celery`."""
    return any(
        _join(base, name, "__init__.py") in paths and _join(base, "__init__.py") not in paths
        for root in _ancestors(source)
        for base in (root, _join(root, "src"))
    )


def _js_file(base: str, paths: frozenset[str]) -> str | None:
    if not base or base.startswith(".."):
        return None
    stem, ext = posixpath.splitext(base)
    candidates = [base, *(base + e for e in _JS_EXTENSIONS)]
    candidates += [stem + e for e in _JS_TO_TS.get(ext, ())]  # `./x.js` written for x.ts
    candidates += [f"{base}/index{e}" for e in _JS_EXTENSIONS]
    return _first(candidates, paths)


def _resolve_js(source: str, spec: str, paths: frozenset[str]) -> tuple[list[str], LinkKind]:
    if spec in (".", "..") or spec.startswith(("./", "../")):
        found = _js_file(posixpath.normpath(_join(posixpath.dirname(source), spec)), paths)
        return ([found], "internal") if found else ([], "unresolved")
    if spec.startswith(("@/", "~/")):  # the usual `paths` alias for the project root or src/
        rest = spec[2:]
        for root in _ancestors(source):
            for sub in (rest, _join("src", rest)):
                found = _js_file(_join(root, sub), paths)
                if found:
                    return [found], "internal"
        return [], "unresolved"
    return [], "external"


def resolve_import(
    source: str, language: str, spec: str, names: str | None, paths: frozenset[str]
) -> tuple[list[str], LinkKind]:
    """The indexed files this import points at (several for `from pkg import a, b`), and how
    sure we are: internal (found), external (a package outside the repository) or unresolved
    (it looks like a path inside the repository, but no indexed file matches)."""
    if language == "python":
        return _resolve_python(source, spec, names.split(",") if names else [], paths)
    if language in ("javascript", "typescript"):
        return _resolve_js(source, spec, paths)
    return [], "external"


def external_name(language: str, spec: str) -> str:
    """`fastapi.routing` -> `fastapi`; `@scope/pkg/sub` -> `@scope/pkg`; `next/link` -> `next`."""
    if language == "python":
        return spec.split(".", 1)[0]
    parts = spec.split("/")
    return "/".join(parts[:2]) if spec.startswith("@") else parts[0]


# ---------- building the graph ----------


def map_facts(index: RepositoryIndex | None) -> tuple[str, str | None]:
    """The state of the dependency map and the commit it describes. "ready" once a whole map has
    been saved, whatever happened to AI search after it; until then, the state of the index."""
    if index is None:
        return "none", None
    return ("ready" if index.mapped_at is not None else index.status), index.map_commit_sha


def load_graph(db: Session, repo_id: uuid.UUID) -> RepoGraph:
    indexed = frozenset(db.scalars(select(MappedFile.path).where(MappedFile.repo_id == repo_id)))
    analyzed = frozenset(p for p in indexed if language_of(p) in SUPPORTED_LANGUAGES)
    graph = RepoGraph(indexed=indexed, analyzed=analyzed)
    rows = db.execute(
        select(
            CodeImport.path,
            CodeImport.spec,
            CodeImport.names,
            CodeImport.line,
            CodeImport.language,
        )
        .where(CodeImport.repo_id == repo_id)
        .order_by(CodeImport.path, CodeImport.line)
        .execution_options(yield_per=_READ_BATCH)
    )
    for path, spec, names, line, language in rows:
        if path not in indexed:  # the map was replaced between the two reads
            continue
        targets, kind = resolve_import(path, language, spec, names, indexed)
        if not targets:
            graph.links.append(Link(path, line, spec, None, kind))
            continue
        for target in targets:
            if target != path:  # a file importing itself is not a dependency
                graph.links.append(Link(path, line, spec, target, "internal"))
    for link in graph.links:
        graph.imports_of.setdefault(link.source, []).append(link)
        if link.target is not None:
            graph.importers_of.setdefault(link.target, []).append(link)
    return graph


# ---------- questions about the graph ----------


@dataclass(frozen=True)
class ImpactFile:
    path: str
    depth: int  # 1 = imports the file directly, 2 = imports one that does, ...


@dataclass(frozen=True)
class Impact:
    direct: int
    total: int
    files: list[ImpactFile]
    truncated: bool


def impact_of(graph: RepoGraph, path: str, limit: int = 100) -> Impact:
    """Every file that imports `path`, directly or through other files (breadth first, so the
    nearest come first). Safe on import cycles."""
    seen = {path}
    found: list[ImpactFile] = []
    queue: deque[tuple[str, int]] = deque([(path, 0)])
    while queue:
        here, depth = queue.popleft()
        for source in sorted({link.source for link in graph.importers_of.get(here, [])}):
            if source not in seen:
                seen.add(source)
                found.append(ImpactFile(source, depth + 1))
                queue.append((source, depth + 1))
    direct = sum(1 for f in found if f.depth == 1)
    return Impact(direct, len(found), found[:limit], len(found) > limit)


def hotspots(graph: RepoGraph, limit: int = 15) -> list[tuple[str, int]]:
    """The files imported by the most other files."""
    counts = {
        target: len({link.source for link in links}) for target, links in graph.importers_of.items()
    }
    return sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))[:limit]


def external_packages(graph: RepoGraph, limit: int = 20) -> list[tuple[str, int]]:
    """Outside packages by how many files use them. Python's standard library is included: from
    an import statement alone, `os` and `fastapi` look the same."""
    users: dict[str, set[str]] = {}
    for link in graph.links:
        if link.kind == "external":
            language = language_of(link.source) or ""
            users.setdefault(external_name(language, link.spec), set()).add(link.source)
    ranked = Counter({name: len(files) for name, files in users.items()})
    return sorted(ranked.items(), key=lambda kv: (-kv[1], kv[0]))[:limit]


def import_cycles(graph: RepoGraph) -> list[list[str]]:
    """Groups of files that import each other in a circle (strongly connected components of two
    or more files), largest first. Kosaraju's two passes: walk the imports noting when each file
    is finished, then walk them backwards from the last one finished; every walk of the second
    pass is one group. Neither recurses, so a long chain cannot overflow the stack."""
    imports: dict[str, list[str]] = {}
    importers: dict[str, list[str]] = {}
    for source, links in graph.imports_of.items():
        for target in {link.target for link in links if link.target is not None}:
            imports.setdefault(source, []).append(target)
            importers.setdefault(target, []).append(source)
    seen: set[str] = set()
    finished = [node for root in imports for node in _finish_order(root, imports, seen)]
    grouped: set[str] = set()
    groups = [_finish_order(root, importers, grouped) for root in reversed(finished)]
    return sorted((sorted(g) for g in groups if len(g) > 1), key=lambda c: (-len(c), c[0]))


def _finish_order(root: str, edges: dict[str, list[str]], seen: set[str]) -> list[str]:
    """Everything reachable from `root` that isn't in `seen` yet, each after all it leads to.
    Adds what it visits to `seen`."""
    if root in seen:
        return []
    seen.add(root)
    order: list[str] = []
    path = [(root, iter(edges.get(root, ())))]
    while path:
        node, rest = path[-1]
        following = next((n for n in rest if n not in seen), None)
        if following is None:
            order.append(node)
            path.pop()
        else:
            seen.add(following)
            path.append((following, iter(edges.get(following, ()))))
    return order
