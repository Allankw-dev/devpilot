"""Draft tests for one file (`POST /orgs/{org_id}/repos/{repo_id}/test-draft`).

Reads the file live from GitHub (the default branch), optionally finds related indexed code and
existing tests, and asks the model for one test file. Nothing runs and nothing is written: no
GitHub call other than reading the file, and no stored draft (docs/TEST_GENERATION.md).
"""

import logging
import uuid

from fastapi import HTTPException, status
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
from app.schemas import DraftCase, DraftTarget, DraftTestsOut
from app.services.github.client import GitHubClient
from app.services.indexing.retrieval import Retriever, file_list
from app.services.limits import enforce_org_daily, enforce_user_rate
from app.services.llm import CallContext, LLMError, LLMService
from app.services.tasks import TaskTarget, recorded_task
from app.services.testgen.draft import SourceFile, draft_tests, is_test_path

logger = logging.getLogger(__name__)

FEATURE = "test_draft"
MAX_PATHS = 5000  # indexed paths looked at for existing tests and taken test paths


def _checked_path(path: str) -> str:
    """Refused before anything costs: a bad path, a credential file, a test already, or a
    language with no code to test."""
    clean = checked_code_path(path)
    if is_test_path(clean):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "This is already a test file. Pick the file it tests instead.",
        )
    require_code_language(clean, "Tests")
    return clean


def run_test_draft(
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
) -> DraftTestsOut:
    repo, installation_id = repo_in_org(db, org_id, repo_id)
    clean = _checked_path(path)
    ref = default_ref(repo)
    # Take the usage slots before anything that costs: the GitHub read and the AI calls.
    enforce_user_rate(
        db, user_id, FEATURE, settings.test_draft_rate_limit_per_minute, what="test drafts"
    )
    enforce_org_daily(db, settings, org_id)
    target = TaskTarget(
        kind="test_draft", repository_id=repo.id, repository=repo.full_name, path=clean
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
        paths = file_list(db, org_id, repo.id, limit=MAX_PATHS)

        try:
            draft = draft_tests(
                llm,
                source,
                related,
                [p for p in paths if is_test_path(p)],
                set(paths),
                ctx,
                max_source_chars=settings.test_draft_max_source_chars,
                max_context_chars=settings.test_draft_max_context_chars,
                max_output_tokens=settings.test_draft_max_output_tokens,
                max_code_chars=settings.test_draft_max_code_chars,
            )
        except LLMError as exc:
            logger.warning("Test draft failed: %s", exc.code)
            raise llm_http_error(exc) from exc

        citations = citations_out(db, org_id, draft.citations)
        for c in citations:
            if c.path == clean:
                # The file was read live from the default branch, not at the indexed commit.
                c.commit_sha = None
        out = DraftTestsOut(
            repository_id=repo.id,
            repository=repo.full_name,
            path=clean,
            ref=ref,
            framework=draft.framework,
            test_path=draft.test_path,
            test_path_note=draft.test_path_note,
            test_path_exists=draft.test_path_exists,
            code=draft.code,
            code_truncated=draft.code_truncated,
            withheld_code_lines=draft.withheld_code_lines,
            source_withheld_lines=view.withheld_lines,
            source_truncated=draft.source_truncated,
            syntax=draft.syntax,
            syntax_error=draft.syntax_error,
            targets=[DraftTarget(name=t.name, found=t.found) for t in draft.targets],
            cases=[DraftCase(name=c.name, checks=c.checks) for c in draft.cases],
            assumptions=draft.assumptions,
            warnings=draft.warnings,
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
            items=len(out.cases),
        )
    return out
