"""What a pull request could affect, from the import statements of the indexed code.

No AI: every claim is an import line someone can look up. The limits are part of the answer:
- the graph describes the default branch as it was last indexed, not the pull request's own code;
- only Python, JavaScript and TypeScript imports are read, so other files are "unknown", never 0;
- a test "reaches" a file when it imports it, directly or through other files. That says the test
  could notice a change, not that it checks it.
"""

from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Literal

from app.services.indexing.graph import ImpactFile, RepoGraph, impact_of
from app.services.indexing.languages import language_of
from app.services.indexing.relationships import SUPPORTED_LANGUAGES
from app.services.source_context import is_test_path

MAX_LISTED = 50  # affected files listed for each changed file; the counts are always complete

State = Literal["known", "not_indexed", "unread_language"]


@dataclass(frozen=True)
class ChangedPath:
    path: str
    status: str  # GitHub's: added, modified, removed, renamed, ...
    previous_path: str | None = None


@dataclass(frozen=True)
class FileImpact:
    path: str
    status: str
    state: State
    is_test: bool
    direct: int = 0
    total: int = 0
    tests: int = 0  # how many of the affected files are tests
    files: list[ImpactFile] = field(default_factory=list)
    truncated: bool = False


@dataclass(frozen=True)
class ImpactReport:
    files: list[FileImpact]  # widest reach first, unknown ones last
    affected: int  # different files that could be affected, not counting the changed ones
    untested: int  # changed source files that no indexed test reaches
    changed_tests: int  # test files in the pull request itself


def pull_request_impact(graph: RepoGraph, changes: Sequence[ChangedPath]) -> ImpactReport:
    out: list[FileImpact] = []
    reached: set[str] = set()
    changed: set[str] = set()
    for change in changes:
        # The index knows a renamed file by its old name.
        known_as = change.path
        if known_as not in graph.indexed and change.previous_path:
            known_as = change.previous_path
        changed.update((change.path, known_as))
        is_test = is_test_path(change.path)
        if known_as not in graph.analyzed:
            read = language_of(known_as) in SUPPORTED_LANGUAGES
            state: State = "not_indexed" if read else "unread_language"
            out.append(FileImpact(change.path, change.status, state, is_test))
            continue
        impact = impact_of(graph, known_as, limit=len(graph.indexed))
        reached.update(f.path for f in impact.files)
        out.append(
            FileImpact(
                path=change.path,
                status=change.status,
                state="known",
                is_test=is_test,
                direct=impact.direct,
                total=impact.total,
                tests=sum(1 for f in impact.files if is_test_path(f.path)),
                files=impact.files[:MAX_LISTED],
                truncated=impact.total > MAX_LISTED,
            )
        )
    out.sort(key=lambda f: (f.state != "known", -f.total, f.path))
    return ImpactReport(
        files=out,
        affected=len(reached - changed),
        untested=sum(
            1
            for f in out
            if f.state == "known" and not f.is_test and f.status != "removed" and f.tests == 0
        ),
        changed_tests=sum(1 for f in out if f.is_test),
    )
