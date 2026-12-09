import uuid
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, status

from app.api.deps import AnyMember, DbSession
from app.api.v1.indexing import _repo_in_org
from app.db.models import RepositoryIndex
from app.schemas import (
    SINGLE_LINE,
    GraphCycle,
    GraphExternal,
    GraphFileOut,
    GraphHotspot,
    GraphImpactFile,
    GraphImpactOut,
    GraphImporterOut,
    GraphImportOut,
    GraphSummaryOut,
)
from app.services.indexing.graph import (
    MAX_CYCLE_FILES,
    MAX_CYCLES,
    RepoGraph,
    external_packages,
    hotspots,
    impact_of,
    import_cycles,
    load_graph,
)
from app.services.indexing.languages import language_of
from app.services.indexing.relationships import SUPPORTED_LANGUAGES

router = APIRouter(tags=["graph"])

PathParam = Annotated[str, Query(pattern=SINGLE_LINE, min_length=1, max_length=500)]


def _index_facts(db: DbSession, repo_id: uuid.UUID) -> tuple[str, str | None]:
    row = db.get(RepositoryIndex, repo_id)
    return ("none", None) if row is None else (row.status, row.commit_sha)


def _internal_pairs(graph: RepoGraph) -> int:
    return len({(link.source, link.target) for link in graph.links if link.target is not None})


@router.get("/orgs/{org_id}/repos/{repo_id}/graph", response_model=GraphSummaryOut)
def graph_summary(repo_id: uuid.UUID, ctx: AnyMember, db: DbSession) -> GraphSummaryOut:
    """What the imports in the indexed code say about the repository's structure: the most
    depended-on files, the outside packages in use and files that import each other in a circle.
    Read from import statements only, so it covers Python, JavaScript and TypeScript."""
    repo = _repo_in_org(db, ctx.org.id, repo_id)
    index_status, commit_sha = _index_facts(db, repo.id)
    graph = load_graph(db, repo.id)
    cycles = import_cycles(graph)
    return GraphSummaryOut(
        index_status=index_status,
        commit_sha=commit_sha,
        indexed_files=len(graph.indexed),
        analyzed_files=len(graph.analyzed),
        languages=sorted(SUPPORTED_LANGUAGES),
        internal_links=_internal_pairs(graph),
        unresolved_links=sum(1 for link in graph.links if link.kind == "unresolved"),
        hotspots=[GraphHotspot(path=p, imported_by=n) for p, n in hotspots(graph)],
        external=[GraphExternal(name=n, files=c) for n, c in external_packages(graph)],
        cycle_count=len(cycles),
        cycles=[
            GraphCycle(
                files=c[:MAX_CYCLE_FILES], size=len(c), truncated=len(c) > MAX_CYCLE_FILES
            )
            for c in cycles[:MAX_CYCLES]
        ],
    )


@router.get("/orgs/{org_id}/repos/{repo_id}/graph/file", response_model=GraphFileOut)
def graph_file(
    repo_id: uuid.UUID, path: PathParam, ctx: AnyMember, db: DbSession
) -> GraphFileOut:
    """What one file imports, which files import it, and which files could be affected if it
    changes (everything that imports it, directly or through other files). The list is evidence
    from import statements, not a promise: code reached some other way is not in it."""
    repo = _repo_in_org(db, ctx.org.id, repo_id)
    graph = load_graph(db, repo.id)
    if path not in graph.indexed:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "That file is not in the index")
    _, commit_sha = _index_facts(db, repo.id)
    language = language_of(path)
    impact = impact_of(graph, path)
    return GraphFileOut(
        path=path,
        language=language,
        analyzed=path in graph.analyzed,
        commit_sha=commit_sha,
        imports=[
            GraphImportOut(spec=link.spec, line=link.line, kind=link.kind, path=link.target)
            for link in graph.imports_of.get(path, [])
        ],
        imported_by=sorted(
            (
                GraphImporterOut(path=link.source, line=link.line)
                for link in graph.importers_of.get(path, [])
            ),
            key=lambda i: (i.path, i.line),
        ),
        impact=GraphImpactOut(
            direct=impact.direct,
            total=impact.total,
            files=[GraphImpactFile(path=f.path, depth=f.depth) for f in impact.files],
            truncated=impact.truncated,
        ),
    )
