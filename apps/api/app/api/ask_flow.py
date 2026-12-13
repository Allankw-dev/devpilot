"""One question answered from the organization's indexed code (`/ask` and conversations)."""

import logging
import uuid
from collections.abc import Sequence

from fastapi import HTTPException, status
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.api.llm_http import llm_http_error
from app.api.v1.indexing import _repo_in_org
from app.core.config import Settings
from app.db.models import EMBEDDING_COLUMN_DIMENSIONS
from app.schemas import AskCitation, AskOut
from app.services.indexing.retrieval import (
    Hit,
    Retriever,
    commit_shas,
    file_list,
    map_commits,
    search_hits,
)
from app.services.limits import enforce_org_daily, enforce_user_rate
from app.services.llm import CallContext, LLMError, LLMService
from app.services.qa.answer import Source, answer_question, source_kind
from app.services.qa.graph_context import (
    IMPORT_LANGUAGE,
    GraphContext,
    build_graph_context,
    wants_dependency_context,
)
from app.services.qa.history import Turn, render_history, search_text

logger = logging.getLogger(__name__)

FEATURE = "ask"


def run_ask(
    *,
    db: Session,
    org_id: uuid.UUID,
    user_id: uuid.UUID,
    settings: Settings,
    llm: LLMService,
    retrieve: Retriever,
    question: str,
    repository_id: uuid.UUID | None,
    history: Sequence[Turn] = (),
) -> AskOut:
    """Find the relevant code, answer, and check the citations. Raises HTTPException with a clear
    message for anything the caller can act on (nothing indexed, AI not set up, quota, ...)."""
    if retrieve is search_hits and db.get_bind().dialect.name != "postgresql":
        raise HTTPException(
            status.HTTP_501_NOT_IMPLEMENTED, "Asking about code needs PostgreSQL with pgvector"
        )
    if llm.embedding_model is None:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, "Embeddings are not configured on the server"
        )
    if repository_id is not None:
        _repo_in_org(db, org_id, repository_id)
    enforce_user_rate(db, user_id, "ask", settings.ask_rate_limit_per_minute, what="questions")
    enforce_org_daily(db, settings, org_id)

    try:
        embedded = llm.embed(
            [search_text(question, history)],
            "query",
            CallContext(feature="ask_retrieval", org_id=org_id, user_id=user_id),
        )
    except LLMError as exc:
        raise llm_http_error(exc) from exc
    vector = embedded.vectors[0]
    if len(vector) != EMBEDDING_COLUMN_DIMENSIONS:
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY, "The embedding model returned an unexpected vector size"
        )

    hits = retrieve(
        db, org_id, vector, repository_id, settings.ask_top_k, settings.ask_max_chunks_per_file
    )
    if not hits:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "Nothing is indexed to answer from. Index a repository first.",
        )
    files = file_list(db, org_id, repository_id) if repository_id is not None else []
    graph = _dependency_context(db, settings, question, hits)

    try:
        answer = answer_question(
            llm,
            question,
            hits,
            files,
            CallContext(feature=FEATURE, org_id=org_id, user_id=user_id),
            max_context_chars=settings.ask_max_context_chars,
            max_output_tokens=settings.ask_max_output_tokens,
            graph=graph,
            history=render_history(history, settings.ask_follow_up_max_chars),
        )
    except LLMError as exc:
        logger.warning("Ask failed: %s", exc.code)
        raise llm_http_error(exc) from exc

    return AskOut(
        answer=answer.text,
        confidence=answer.confidence,
        missing_context=answer.missing_context,
        citations=citations_out(db, org_id, answer.citations),
        sources_considered=answer.sources_considered,
        model=answer.model,
        input_tokens=answer.usage.input_tokens,
        output_tokens=answer.usage.output_tokens,
    )


def citations_out(db: Session, org_id: uuid.UUID, cited: list[Source]) -> list[AskCitation]:
    """Checked citations as the API returns them, each with the commit its lines were read at: the
    AI index's for code, the dependency map's for an import statement."""
    commits = commit_shas(db, org_id, ((s.hit.repo_id, s.hit.path) for s in cited))
    maps = map_commits(
        db, org_id, (s.hit.repo_id for s in cited if s.hit.language == IMPORT_LANGUAGE)
    )
    return [
        AskCitation(
            n=s.n,
            repository_id=s.hit.repo_id,
            repository=s.hit.repository,
            path=s.hit.path,
            start_line=s.hit.start_line,
            end_line=s.hit.end_line,
            symbol=s.hit.symbol,
            score=s.hit.score,
            kind=source_kind(s.hit),
            commit_sha=(
                maps.get(s.hit.repo_id)
                if s.hit.language == IMPORT_LANGUAGE
                else commits.get((s.hit.repo_id, s.hit.path))
            ),
        )
        for s in cited
    ]


def _dependency_context(
    db: Session, settings: Settings, question: str, hits: list[Hit]
) -> GraphContext | None:
    """Import facts for a question about what depends on what. They only add to the answer, so a
    failure to read them is logged and the question is answered without them.

    The read runs in a savepoint: on PostgreSQL a failed statement aborts the whole transaction,
    and the citation lookup after the answer would then fail too."""
    if not settings.ask_use_dependency_graph or not wants_dependency_context(question):
        return None
    try:
        with db.begin_nested():
            return build_graph_context(
                db,
                hits,
                max_files=settings.ask_graph_max_files,
                max_lines=settings.ask_graph_max_lines,
            )
    except SQLAlchemyError:
        logger.warning("Ask: could not read the dependency graph; answering without it")
        return None
