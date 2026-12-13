import logging
import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import AnyMember, DbSession, JobsDep, MemberCtx, get_llm
from app.api.llm_http import NO_EMBEDDINGS, llm_http_error
from app.core.config import Settings, get_settings
from app.core.secrets import secret_box
from app.db.models import (
    EMBEDDING_COLUMN_DIMENSIONS,
    GithubInstallation,
    Repository,
    RepositoryIndex,
)
from app.jobs.dispatch import JobQueueUnavailable
from app.schemas import IndexOut, SearchHit, SearchOut, SearchRequest
from app.services.audit import record_audit
from app.services.billing.plans import check_repo_room
from app.services.indexing.pipeline import abort_request, request_index
from app.services.indexing.retrieval import commit_shas, search_hits
from app.services.job_control import cancel_job
from app.services.limits import enforce_org_daily, enforce_user_rate
from app.services.llm import CallContext, LLMError, LLMService
from app.services.llm.workspace import ai_setup

logger = logging.getLogger(__name__)
router = APIRouter(tags=["indexing"])

Config = Annotated[Settings, Depends(get_settings)]
SNIPPET_CHARS = 2000


def index_out(row: RepositoryIndex | None) -> IndexOut:
    if row is None:
        return IndexOut(
            status="none",
            files=0,
            chunks=0,
            skipped_files=0,
            skipped_chunks=0,
            indexed_at=None,
            queued_at=None,
            error=None,
            mapped_files=0,
            mapped_at=None,
            map_commit_sha=None,
            searchable=False,
        )
    return IndexOut(
        status=row.status,
        files=row.files_indexed or 0,
        chunks=row.chunks_total or 0,
        skipped_files=row.files_skipped or 0,
        skipped_chunks=row.chunks_skipped or 0,
        indexed_at=row.finished_at if row.status == "ready" else None,
        queued_at=row.queued_at,
        error=row.error,
        mapped_files=row.files_mapped or 0,
        mapped_at=row.mapped_at,
        map_commit_sha=row.map_commit_sha,
        searchable=row.commit_sha is not None and bool(row.chunks_total),
    )


def _why_map_only(db: Session, settings: Settings, org_id: uuid.UUID) -> str | None:
    """Why this index can only build the dependency map, or None after taking an AI usage slot.
    The map needs no AI, so neither reason is a refusal."""
    setup = ai_setup(db, settings, org_id)
    if not setup.embeddings and (settings.gemini_embedding_model or "").strip():
        if setup.own_keys or secret_box(settings) is not None:
            return "AI search needs a Gemini key (Integrations). Only the dependency map was built."
    missing = [] if setup.embeddings else settings.embedding_missing_settings()
    if settings.embedding_dimensions != EMBEDDING_COLUMN_DIMENSIONS:
        missing = [*missing, f"EMBEDDING_DIMENSIONS={EMBEDDING_COLUMN_DIMENSIONS}"]
    if missing:
        logger.warning("AI search is not set up; needed settings: %s", ", ".join(missing))
        return "AI search isn't set up on this server, so only the dependency map was built."
    try:
        enforce_org_daily(db, settings, org_id)
    except HTTPException as exc:
        return f"{exc.detail} Only the dependency map was built."
    return None


def _repo_in_org(db: Session, org_id: uuid.UUID, repo_id: uuid.UUID) -> Repository:
    """A repository, but only if it belongs to this organization (else 404, never a hint)."""
    repo = db.scalar(
        select(Repository)
        .join(GithubInstallation, Repository.installation_id == GithubInstallation.id)
        .where(Repository.id == repo_id, GithubInstallation.org_id == org_id)
    )
    if repo is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Repository not found")
    return repo


@router.get("/orgs/{org_id}/repos/{repo_id}/index", response_model=IndexOut)
def get_index(repo_id: uuid.UUID, ctx: AnyMember, db: DbSession) -> IndexOut:
    repo = _repo_in_org(db, ctx.org.id, repo_id)
    return index_out(db.get(RepositoryIndex, repo.id))


@router.post(
    "/orgs/{org_id}/repos/{repo_id}/index",
    response_model=IndexOut,
    status_code=status.HTTP_202_ACCEPTED,
)
def start_index(
    repo_id: uuid.UUID, ctx: MemberCtx, db: DbSession, settings: Config, jobs: JobsDep
) -> IndexOut:
    """Index (or re-index) a repository: its dependency map, which needs no AI, then AI search.
    Embedding costs tokens, so it needs at least the member role; unchanged files are skipped. When
    AI can't be used now, only the map is built and the index says why."""
    repo = _repo_in_org(db, ctx.org.id, repo_id)

    if not repo.default_branch:
        raise HTTPException(status.HTTP_409_CONFLICT, "This repository has no default branch yet")
    # The plan's repository limit first, so a refused index costs no usage slot.
    check_repo_room(db, settings, ctx.org.id, repo.id)
    # Usage slots are taken before anything is reserved, like a review or a CI analysis: one from
    # the person's per-minute limit and, when embedding calls will be made, one from the
    # organization's daily AI request cap.
    enforce_user_rate(
        db, ctx.user.id, "index", settings.index_rate_limit_per_minute, what="index requests"
    )
    map_only = _why_map_only(db, settings, ctx.org.id)

    run_id = request_index(
        db,
        repo.id,
        ctx.user.id,
        audit=lambda: record_audit(
            db,
            org_id=ctx.org.id,
            actor_id=ctx.user.id,
            action="repository.index_requested",
            target_type="repository",
            target_id=repo.id,
            details={"repository": repo.full_name},
        ),
    )
    if run_id is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "This repository is already being indexed")
    queued = index_out(db.get(RepositoryIndex, repo.id))
    try:
        jobs.index_repository(repo.id, run_id, map_only=map_only)
    except JobQueueUnavailable as exc:
        abort_request(db, repo.id, run_id, str(exc))
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(exc)) from exc
    return queued


@router.post("/orgs/{org_id}/repos/{repo_id}/index/cancel", response_model=IndexOut)
def cancel_index(repo_id: uuid.UUID, ctx: MemberCtx, db: DbSession) -> IndexOut:
    """Stop an index that is queued or running. Whoever may start one may stop one. Cancelling
    twice is fine; cancelling an index that has already finished is a conflict. Files already
    saved by a running index stay saved, and re-indexing continues from them."""
    repo = _repo_in_org(db, ctx.org.id, repo_id)
    outcome = cancel_job(db, RepositoryIndex, RepositoryIndex.repo_id, repo.id)
    if outcome == "finished":
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "There is nothing to cancel: this repository is not being indexed",
        )
    if outcome == "cancelled":
        record_audit(
            db,
            org_id=ctx.org.id,
            actor_id=ctx.user.id,
            action="repository.index_cancelled",
            target_type="repository",
            target_id=repo.id,
            details={"repository": repo.full_name},
        )
        db.commit()
    return index_out(db.get(RepositoryIndex, repo.id, populate_existing=True))


@router.post("/orgs/{org_id}/search", response_model=SearchOut)
def search_code(
    body: SearchRequest,
    ctx: MemberCtx,
    db: DbSession,
    llm: Annotated[LLMService, Depends(get_llm)],
    settings: Config,
) -> SearchOut:
    """Semantic code search over this organization's indexed repositories."""
    if db.get_bind().dialect.name != "postgresql":
        raise HTTPException(
            status.HTTP_501_NOT_IMPLEMENTED, "Code search needs PostgreSQL with pgvector"
        )
    if llm.embedding_model is None:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, NO_EMBEDDINGS
        )
    if body.repository_id is not None:
        _repo_in_org(db, ctx.org.id, body.repository_id)

    # Embedding the query is an AI call: take a usage slot first, as every AI feature does.
    enforce_user_rate(
        db, ctx.user.id, "code_search", settings.search_rate_limit_per_minute, what="searches"
    )
    enforce_org_daily(db, settings, ctx.org.id)
    try:
        embedded = llm.embed(
            [body.query],
            "query",
            CallContext(feature="code_search", org_id=ctx.org.id, user_id=ctx.user.id),
        )
    except LLMError as exc:
        raise llm_http_error(exc) from exc
    vector = embedded.vectors[0]
    if len(vector) != EMBEDDING_COLUMN_DIMENSIONS:
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY, "The embedding model returned an unexpected vector size"
        )

    found = search_hits(db, ctx.org.id, vector, body.repository_id, body.limit)
    commits = commit_shas(db, ctx.org.id, ((h.repo_id, h.path) for h in found))
    return SearchOut(
        results=[
            SearchHit(
                repository_id=h.repo_id,
                repository=h.repository,
                path=h.path,
                start_line=h.start_line,
                end_line=h.end_line,
                symbol=h.symbol,
                language=h.language,
                score=h.score,
                content=h.content[:SNIPPET_CHARS],
                also_in=h.also_in,
                commit_sha=commits.get((h.repo_id, h.path)),
            )
            for h in found
        ]
    )
