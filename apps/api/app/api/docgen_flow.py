"""Draft documentation for one file (`POST /orgs/{org_id}/repos/{repo_id}/doc-draft`).

Reads the file live from GitHub (the default branch), optionally finds related indexed code, and
asks the model for an overview and doc comments. Nothing is written: no GitHub call other than
reading the file, and no stored draft (docs/DOC_GENERATION.md).
"""

import logging
import uuid

from sqlalchemy.orm import Session

from app.api.ask_flow import citations_out
from app.api.file_flow import (
    checked_code_path,
    default_ref,
    read_source,
    related_code,
    repo_in_org,
    require_code_language,
)
from app.api.llm_http import llm_http_error
from app.core.config import Settings
from app.schemas import DocEntryOut, DraftDocsOut
from app.services.docgen.draft import draft_docs
from app.services.github.client import GitHubClient
from app.services.indexing.retrieval import Retriever
from app.services.limits import enforce_org_daily, enforce_user_rate
from app.services.llm import CallContext, LLMError, LLMService
from app.services.source_context import SourceFile
from app.services.tasks import TaskTarget, recorded_task

logger = logging.getLogger(__name__)

FEATURE = "doc_draft"


def run_doc_draft(
    *,
    db: Session,
    org_id: uuid.UUID,
    user_id: uuid.UUID,
    settings: Settings,
    llm: LLMService,
    retrieve: Retriever,
    github: GitHubClient,
    repo_id: uuid.UUID,
    path: str,
) -> DraftDocsOut:
    repo, installation_id = repo_in_org(db, org_id, repo_id)
    clean = checked_code_path(path)
    require_code_language(clean, "Documentation")
    ref = default_ref(repo)
    # Take the usage slots before anything that costs: the GitHub read and the AI calls.
    enforce_user_rate(
        db, user_id, FEATURE, settings.doc_draft_rate_limit_per_minute, what="documentation drafts"
    )
    enforce_org_daily(db, settings, org_id)
    target = TaskTarget(
        kind="doc_draft", repository_id=repo.id, repository=repo.full_name, path=clean
    )
    with recorded_task(db, org_id=org_id, user_id=user_id, target=target) as task:
        view = read_source(github, installation_id, repo, clean, ref)
        assert view.content is not None

        source = SourceFile(
            repo_id=repo.id,
            repository=repo.full_name,
            path=clean,
            language=view.language,
            content=view.content,  # credential-looking lines already withheld
        )
        ctx = CallContext(feature=FEATURE, org_id=org_id, user_id=user_id)
        related = related_code(db, settings, llm, retrieve, org_id, repo.id, view.content, ctx)
        try:
            draft = draft_docs(
                llm,
                source,
                related,
                ctx,
                max_source_chars=settings.doc_draft_max_source_chars,
                max_context_chars=settings.doc_draft_max_context_chars,
                max_output_tokens=settings.doc_draft_max_output_tokens,
            )
        except LLMError as exc:
            logger.warning("Documentation draft failed: %s", exc.code)
            raise llm_http_error(exc) from exc

        citations = citations_out(db, org_id, draft.citations)
        for c in citations:
            if c.path == clean:
                # The file was read live from the default branch, not at the indexed commit.
                c.commit_sha = None
        out = DraftDocsOut(
            repository_id=repo.id,
            repository=repo.full_name,
            path=clean,
            ref=ref,
            language=view.language,
            overview=draft.overview,
            entries=[
                DocEntryOut(
                    name=e.name,
                    kind=e.kind,  # one of KINDS, checked in draft_docs
                    line=e.line,
                    summary=e.summary,
                    comment=e.comment,
                    comment_ok=e.comment_ok,
                    comment_note=e.comment_note,
                )
                for e in draft.entries
            ],
            withheld_comment_lines=draft.withheld_comment_lines,
            source_withheld_lines=view.withheld_lines,
            source_truncated=draft.source_truncated,
            confidence=draft.confidence,
            citations=citations,
            sources_considered=draft.sources_considered,
            model=draft.model,
            input_tokens=draft.usage.input_tokens,
            output_tokens=draft.usage.output_tokens,
        )
        task.finish(
            model=out.model,
            input_tokens=out.input_tokens,
            output_tokens=out.output_tokens,
            confidence=out.confidence,
            items=len(out.entries),
        )
    return out
