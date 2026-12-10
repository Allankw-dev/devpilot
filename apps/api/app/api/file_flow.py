"""Reading one source file for an AI draft (tests, documentation): checks that cost nothing first,
then the live GitHub read, then optional related code from the index. Read-only throughout."""

import uuid

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.github_http import github_http_error
from app.api.llm_http import llm_http_error
from app.core.config import Settings
from app.db.models import EMBEDDING_COLUMN_DIMENSIONS, GithubInstallation, Repository
from app.services.github.browse import BadPath, FileView, check_path, read_file
from app.services.github.client import GitHubClient, GitHubError
from app.services.indexing.filters import is_secret_name
from app.services.indexing.languages import language_of
from app.services.indexing.retrieval import Hit, Retriever, search_hits
from app.services.llm import CallContext, LLMError, LLMService

# Languages that hold code worth drafting tests or documentation for.
CODE_LANGUAGES = frozenset(
    {
        "c", "cpp", "csharp", "dart", "go", "groovy", "java", "javascript", "kotlin", "lua",
        "php", "python", "r", "ruby", "rust", "scala", "shell", "svelte", "swift", "typescript",
        "vue",
    }
)  # fmt: skip

SECRET_FILE = "This file's name says it holds credentials, so DevPilot never reads it."


def repo_in_org(db: Session, org_id: uuid.UUID, repo_id: uuid.UUID) -> tuple[Repository, int]:
    """The repository and its GitHub installation id, if this organization has it."""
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


def checked_code_path(path: str) -> str:
    """A plain relative path to a source code file that isn't named like a credential store."""
    try:
        clean = check_path(path)
    except BadPath as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc
    if is_secret_name(clean):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, SECRET_FILE)
    return clean


def require_code_language(path: str, what: str) -> None:
    if language_of(path) not in CODE_LANGUAGES:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            f"{what} can be drafted for source code files only.",
        )


def default_ref(repo: Repository) -> str:
    if not repo.default_branch:
        raise HTTPException(status.HTTP_409_CONFLICT, "This repository has no default branch yet.")
    return repo.default_branch


def read_source(
    github: GitHubClient, installation_id: int, repo: Repository, path: str, ref: str
) -> FileView:
    """The file as text, with credential-looking lines already withheld. Anything else is a
    clear error: missing, a folder, binary, too large or empty."""
    try:
        view = read_file(github, installation_id, repo.full_name, path, ref)
    except BadPath as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc
    except GitHubError as exc:
        raise github_http_error(exc, "GitHub has no such file on the default branch") from exc
    if view.content is None:
        reason = {
            "secret_file": SECRET_FILE,
            "binary": "This is a binary file, so there is no code to read.",
            "too_large": "This file is too large to draft for.",
        }
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY, reason.get(view.not_shown or "", "Not readable.")
        )
    if not view.content.strip():
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "This file is empty.")
    return view


def related_code(
    db: Session,
    settings: Settings,
    llm: LLMService,
    retrieve: Retriever,
    org_id: uuid.UUID,
    repo_id: uuid.UUID,
    content: str,
    ctx: CallContext,
) -> list[Hit]:
    """Indexed code near the file, if code search is available here. A draft works without it
    (the file itself is the main source), so its absence is not an error."""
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
