"""Dependency facts for questions about what depends on what.

When a question is about impact ("what could break if I change X?", "who uses Y?"), the code found
by search is not enough: the files that *import* X may share no words with the question, so search
never sees them. The dependency graph (`services/indexing/graph.py`) knows them exactly, so for
such questions the model is also given:

- import statements as numbered sources, one per statement. Each is a real file and line, so it is
  cited and checked like any other source, and the reader can click through to the line;
- a short summary computed here, not by the model: how many files import each file, and how many
  could be reached through other files.

Neither says what the code does, only which files import which, and the prompt says so. Repository
text in both (paths, import names) is untrusted and goes in untrusted blocks like everything else.
"""

import re
import uuid
from dataclasses import dataclass, field

from sqlalchemy.orm import Session

from app.services.indexing.graph import Link, RepoGraph, impact_of, load_graph
from app.services.indexing.languages import language_of
from app.services.indexing.relationships import SUPPORTED_LANGUAGES
from app.services.indexing.retrieval import Hit

IMPORT_LANGUAGE = "import-graph"  # marks a Hit that is an import statement, not a piece of code
MAX_OUTGOING_PER_FILE = 4
MAX_NAMED_BEYOND_DIRECT = 8

# Questions that are about how files depend on each other. A false positive costs a few extra lines
# of context; a false negative is the old behaviour, so the net is wide on purpose but not "change".
_ABOUT_DEPENDENCIES = re.compile(
    r"\b(break|breaks|broken|breaking|affect\w*|impact\w*|depend\w*|import\w*|imports?|"
    r"callers?|call sites?|blast radius|refactor\w*|renam\w*|circular|cycles?|"
    r"(?:who|what|which)\s+(?:files?\s+|code\s+|modules?\s+)?(?:uses?|calls?|needs?|requires?)|"
    r"used by|safe to (?:remove|delete|change|rename)|"
    r"if i (?:change|modify|remove|delete|rename|rewrite|move))\b",
    re.IGNORECASE,
)


def wants_dependency_context(question: str) -> bool:
    return bool(_ABOUT_DEPENDENCIES.search(question))


@dataclass(frozen=True)
class GraphContext:
    sources: list[Hit] = field(default_factory=list)  # one import statement each
    summary: str = ""  # computed counts, for the prompt; "" when there is nothing to say


def _import_hit(repo_id: uuid.UUID, repository: str, link: Link) -> Hit:
    target = link.target or link.spec
    written = f" (written as {link.spec})" if link.target and link.target != link.spec else ""
    return Hit(
        repo_id=repo_id,
        repository=repository,
        path=link.source,
        start_line=link.line,
        end_line=link.line,
        symbol=None,
        language=IMPORT_LANGUAGE,
        content=f"{link.source} line {link.line} imports {target}{written}",
        score=1.0,
    )


def build_graph_context(
    db: Session, hits: list[Hit], *, max_files: int, max_lines: int
) -> GraphContext:
    """Import facts about the best-matching files (in the languages whose imports are read)."""
    focus: list[Hit] = []
    seen: set[tuple[uuid.UUID, str]] = set()
    for hit in hits:
        key = (hit.repo_id, hit.path)
        if key in seen or language_of(hit.path) not in SUPPORTED_LANGUAGES:
            continue
        seen.add(key)
        focus.append(hit)
        if len(focus) == max_files:
            break
    if not focus:
        return GraphContext()

    graphs: dict[uuid.UUID, RepoGraph] = {}
    per_file = max(2, max_lines // len(focus))
    sources: list[Hit] = []
    summary: list[str] = []
    for hit in focus:
        if hit.repo_id not in graphs:
            graphs[hit.repo_id] = load_graph(db, hit.repo_id)
        graph = graphs[hit.repo_id]
        if hit.path not in graph.indexed:
            continue
        importers = sorted(graph.importers_of.get(hit.path, []), key=lambda k: (k.source, k.line))
        outgoing = [k for k in graph.imports_of.get(hit.path, []) if k.target is not None]
        impact = impact_of(graph, hit.path, limit=MAX_NAMED_BEYOND_DIRECT + 50)
        name = f"{hit.repository} {hit.path}"
        if impact.total == 0:
            summary.append(f"{name}: no other indexed file imports it.")
        else:
            line = f"{name}: imported directly by {impact.direct} file(s)"
            if impact.total > impact.direct:
                beyond = [f.path for f in impact.files if f.depth > 1][:MAX_NAMED_BEYOND_DIRECT]
                line += (
                    f", and {impact.total - impact.direct} more file(s) could be reached through "
                    f"them (for example {', '.join(beyond)})"
                )
            summary.append(line + ".")
        links = [*importers[:per_file], *outgoing[:MAX_OUTGOING_PER_FILE]]
        sources.extend(_import_hit(hit.repo_id, hit.repository, k) for k in links)

    unique: dict[tuple[str, int, str], Hit] = {}
    for s in sources:
        unique.setdefault((s.path, s.start_line, s.content), s)
    return GraphContext(list(unique.values())[:max_lines], "\n".join(summary))
