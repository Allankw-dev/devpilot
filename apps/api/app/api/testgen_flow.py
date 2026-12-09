"""Draft tests for one file (`POST /orgs/{org_id}/repos/{repo_id}/test-draft`).

Reads the file live from GitHub (the default branch), optionally finds related indexed code and
existing tests, and asks the model for one test file. Nothing runs and nothing is written: no
GitHub call other than reading the file, and no stored draft (docs/TEST_GENERATION.md).
"""

import logging
import uuid

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.ask_flow import citations_out
from app.api.github_http import github_http_error
from app.api.llm_http import llm_http_error
from app.core.config import Settings
from app.db.models import EMBEDDING_COLUMN_DIMENSIONS, GithubInstallation, Repository
from app.schemas import DraftCase, DraftTarget, DraftTestsOut
from app.services.github.browse import BadPath, check_path, read_file
from app.services.github.client import GitHubClient, GitHubError
from app.services.indexing.filters import is_secret_name
from app.services.indexing.languages import language_of
from app.services.indexing.retrieval import Hit, Retriever, file_list, search_hits
from app.services.limits import enforce_org_daily, enforce_user_rate
from app.services.llm import CallContext, LLMError, LLMService
from app.services.testgen.draft import SourceFile, draft_tests, is_test_path

logger = logging.getLogger(__name__)

FEATURE = "test_draft"
MAX_PATHS = 5000  # indexed paths looked at for existing tests and taken test paths

# Languages that hold code someone would write tests for.
CODE_LANGUAGES = frozenset(
    {
        "c", "cpp", "csharp", "dart", "go", "groovy", "java", "javascript", "kotlin", "lua",
        "php", "python", "r", "ruby", "rust", "scala", "shell", "svelte", "swift", "typescript",
        "vue",
    }
)  # fmt: skip


def _repo_in_org(db: Session, org_id: uuid.UUID, repo_id: uuid.UUID) -> tuple[Repository, int]:
    row = db.execute(
        select(Repository, GithubInstallation)
        .join(GithubInstallation, GithubInstallation.id == Repository.installation_id)
        .where(Repository.id == repo_id, GithubInstallation.org_id == org_id)
    ).first()
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Repository not found")
    repo, installation = row[0], row[1]
    if installation.suspended_at is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "The GitHub installation is suspended.")
    return repo, installation.installation_id


def _checked_path(path: str) -> str:
    """The file to draft tests for, refused before anything costs: not a credential file, not a
    test already, and a language with code to test."""
    try:
        clean = check_path(path)
    except BadPath as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc
    if is_secret_name(clean):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "This file's name says it holds credentials, so DevPilot never reads it.",
        )
    if is_test_path(clean):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "This is already a test file. Pick the file it tests instead.",
        )
    if language_of(clean) not in CODE_LANGUAGES:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "Tests can be drafted for source code files only.",
        )
    return clean


def _related(
    db: Session,
    settings: Settings,
    llm: LLMService,
    retrieve: Retriever,
    org_id: uuid.UUID,
    repo_id: uuid.UUID,
    content: str,
    ctx: CallContext,
) -> list[Hit]:
    """Indexed code near the file, if code search is available here. The draft works without
    it (the file itself is the main source), so its absence is not an error."""
    if llm.embedding_model is None:
        return []
    if retrieve is search_hits and db.get_bind().dialect.name != "postgresql":
        return []
    try:
        embedded = llm.embed([content[:2000]], "query", ctx)
    except LLMError as exc:
        raise llm_http_error(exc) from exc
    vector = embedded.vectors[0]
    if len(vector) != EMBEDDING_COLUMN_DIMENSIONS:
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY, "The embedding model returned an unexpected vector size"
        )
    return retrieve(
        db, org_id, vector, repo_id, settings.ask_top_k, settings.ask_max_chunks_per_file
    )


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
    repo, installation_id = _repo_in_org(db, org_id, repo_id)
    clean = _checked_path(path)
    ref = repo.default_branch
    if not ref:
        raise HTTPException(status.HTTP_409_CONFLICT, "This repository has no default branch yet.")
    # Take the usage slots before anything that costs: the GitHub read and the AI calls.
    enforce_user_rate(
        db, user_id, FEATURE, settings.test_draft_rate_limit_per_minute, what="test drafts"
    )
    enforce_org_daily(db, settings, org_id)

    try:
        view = read_file(github, installation_id, repo.full_name, clean, ref)
    except BadPath as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc
    except GitHubError as exc:
        raise github_http_error(exc, "GitHub has no such file on the default branch") from exc
    if view.content is None:
        reason = {
            "secret_file": "This file's name says it holds credentials, so it is never read.",
            "binary": "This is a binary file, so there is no code to test.",
            "too_large": "This file is too large to draft tests for.",
        }
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, reason.get(view.not_shown or "", "Not readable.")
        )
    if not view.content.strip():
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "This file is empty.")

    source = SourceFile(
        repo_id=repo.id,
        repository=repo.full_name,
        path=clean,
        language=view.language,
        content=view.content,  # credential-looking lines already withheld
    )
    ctx = CallContext(feature=FEATURE, org_id=org_id, user_id=user_id)
    related = _related(db, settings, llm, retrieve, org_id, repo.id, view.content, ctx)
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
    return DraftTestsOut(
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
