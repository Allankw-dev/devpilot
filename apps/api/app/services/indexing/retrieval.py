"""Finding indexed code by meaning. Used by code search and by question answering.

Everything here is scoped to one organization: a chunk is only ever returned if its repository
belongs to an installation of that organization.
"""

import logging
import uuid
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass, field

from sqlalchemy import ColumnElement, select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from app.db.models import (
    CodeChunk,
    GithubInstallation,
    IndexedFile,
    Repository,
    RepositoryIndex,
)

logger = logging.getLogger(__name__)

OVERFETCH = 4  # candidates per wanted result, so removing copies still leaves enough
MAX_ALSO_IN = 5
MAX_CANDIDATES = 100
_VECTOR_SETTINGS = ("hnsw.ef_search = 100", "hnsw.iterative_scan = 'relaxed_order'")


@dataclass
class Hit:
    repo_id: uuid.UUID
    repository: str
    path: str
    start_line: int
    end_line: int
    symbol: str | None
    language: str | None
    content: str
    score: float  # cosine similarity, higher is closer
    also_in: list[str] = field(default_factory=list)  # other files with exactly this code


# (db, org_id, query vector, optional repository, how many, max per file) -> best first
Retriever = Callable[
    [Session, uuid.UUID, Sequence[float], uuid.UUID | None, int, int | None], list[Hit]
]


def _tune_vector_search(db: Session) -> None:
    """Best-effort settings so organization filtering doesn't starve the results. Older
    pgvector versions don't know some of them; that must not break the search."""
    for setting in _VECTOR_SETTINGS:
        try:
            with db.begin_nested():
                db.execute(text(f"SET LOCAL {setting}"))
        except DBAPIError:
            logger.debug("pgvector setting not available: %s", setting)


def search_hits(
    db: Session,
    org_id: uuid.UUID,
    vector: Sequence[float],
    repo_id: uuid.UUID | None,
    limit: int,
    max_per_path: int | None = None,
) -> list[Hit]:
    """The `limit` closest distinct pieces of code. Copies of the same code are collapsed into
    one hit that lists where else it appears. With `max_per_path`, no single file supplies more
    than that many hits, so a long README can't crowd out the actual code."""
    _tune_vector_search(db)
    distance: ColumnElement[float] = CodeChunk.embedding.cosine_distance(list(vector))
    stmt = (
        select(CodeChunk, Repository.full_name, distance.label("distance"))
        .join(Repository, Repository.id == CodeChunk.repo_id)
        .join(GithubInstallation, GithubInstallation.id == Repository.installation_id)
        .where(GithubInstallation.org_id == org_id)  # never leaves the caller's organization
        .order_by(distance)
        .limit(min(limit * OVERFETCH, MAX_CANDIDATES))
    )
    if repo_id is not None:
        stmt = stmt.where(CodeChunk.repo_id == repo_id)

    hits: list[Hit] = []
    by_content: dict[str, Hit] = {}
    per_path: dict[tuple[uuid.UUID, str], int] = {}
    for chunk, full_name, dist in db.execute(stmt).all():
        first = by_content.get(chunk.content)
        if first is not None:  # the same code again: note where, don't repeat it
            where = chunk.path if first.repository == full_name else f"{full_name}: {chunk.path}"
            if len(first.also_in) < MAX_ALSO_IN and where not in first.also_in:
                first.also_in.append(where)
            continue
        if len(hits) >= limit:
            continue  # keep scanning only to credit copies of hits we already have
        key = (chunk.repo_id, chunk.path)
        if max_per_path is not None and per_path.get(key, 0) >= max_per_path:
            continue
        per_path[key] = per_path.get(key, 0) + 1
        hit = Hit(
            repo_id=chunk.repo_id,
            repository=full_name,
            path=chunk.path,
            start_line=chunk.start_line,
            end_line=chunk.end_line,
            symbol=chunk.symbol,
            language=chunk.language,
            content=chunk.content,
            score=round(1.0 - float(dist), 4),
        )
        by_content[chunk.content] = hit
        hits.append(hit)
    return hits


def file_list(db: Session, org_id: uuid.UUID, repo_id: uuid.UUID, limit: int = 300) -> list[str]:
    """Paths of the indexed files of one repository, shallow ones first. Gives a model a map
    of the project without any file contents."""
    paths = db.scalars(
        select(IndexedFile.path)
        .join(Repository, Repository.id == IndexedFile.repo_id)
        .join(GithubInstallation, GithubInstallation.id == Repository.installation_id)
        .where(IndexedFile.repo_id == repo_id, GithubInstallation.org_id == org_id)
    ).all()
    return sorted(paths, key=lambda p: (p.count("/"), p))[:limit]


def commit_shas(
    db: Session, org_id: uuid.UUID, keys: Iterable[tuple[uuid.UUID, str]]
) -> dict[tuple[uuid.UUID, str], str]:
    """The commit each (repository, path) was indexed at, for links to the exact lines. Files with
    no recorded commit, and anything outside the caller's organization, are left out."""
    wanted = set(keys)
    if not wanted:
        return {}
    rows = db.execute(
        select(IndexedFile.repo_id, IndexedFile.path, IndexedFile.commit_sha)
        .join(Repository, Repository.id == IndexedFile.repo_id)
        .join(GithubInstallation, GithubInstallation.id == Repository.installation_id)
        .where(GithubInstallation.org_id == org_id)  # never leaves the caller's organization
        .where(IndexedFile.repo_id.in_({repo for repo, _ in wanted}))
        .where(IndexedFile.path.in_({path for _, path in wanted}))
        .where(IndexedFile.commit_sha.is_not(None))
    ).all()
    return {
        (repo, path): sha for repo, path, sha in rows if (repo, path) in wanted and sha is not None
    }


def map_commits(
    db: Session, org_id: uuid.UUID, repo_ids: Iterable[uuid.UUID]
) -> dict[uuid.UUID, str]:
    """The commit each repository's dependency map was read at. An import statement is quoted from
    the map, which can be newer than the code AI search has."""
    wanted = set(repo_ids)
    if not wanted:
        return {}
    rows = db.execute(
        select(RepositoryIndex.repo_id, RepositoryIndex.map_commit_sha)
        .join(Repository, Repository.id == RepositoryIndex.repo_id)
        .join(GithubInstallation, GithubInstallation.id == Repository.installation_id)
        .where(GithubInstallation.org_id == org_id)  # never leaves the caller's organization
        .where(RepositoryIndex.repo_id.in_(wanted))
    ).all()
    return {repo_id: sha for repo_id, sha in rows if sha is not None}
