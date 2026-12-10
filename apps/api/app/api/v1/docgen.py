import uuid
from typing import Annotated

from fastapi import APIRouter, Depends

from app.api.deps import DbSession, MemberCtx, get_github_client, get_llm, get_retriever
from app.api.docgen_flow import run_doc_draft
from app.core.config import Settings, get_settings
from app.schemas import DraftDocsOut, DraftDocsRequest
from app.services.github.client import GitHubClient
from app.services.indexing.retrieval import Retriever
from app.services.llm import LLMService

router = APIRouter(tags=["documentation drafts"])


@router.post("/orgs/{org_id}/repos/{repo_id}/doc-draft", response_model=DraftDocsOut)
def draft_docs_for_file(
    repo_id: uuid.UUID,
    body: DraftDocsRequest,
    ctx: MemberCtx,
    db: DbSession,
    settings: Annotated[Settings, Depends(get_settings)],
    llm: Annotated[LLMService, Depends(get_llm)],
    retrieve: Annotated[Retriever, Depends(get_retriever)],
    github: Annotated[GitHubClient, Depends(get_github_client)],
) -> DraftDocsOut:
    """Proposed documentation for one file on the default branch, citing its lines. Nothing is
    stored or written to GitHub; members and above, like Ask."""
    return run_doc_draft(
        db=db,
        org_id=ctx.org.id,
        user_id=ctx.user.id,
        settings=settings,
        llm=llm,
        retrieve=retrieve,
        github=github,
        repo_id=repo_id,
        path=body.path,
    )
