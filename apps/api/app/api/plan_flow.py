"""A read-only plan for one GitHub issue (`POST /orgs/{org_id}/issues/{issue_id}/plan`).

Reads the issue from GitHub, finds the related indexed code, and asks the model for a plan with
checked citations. Writes nothing: no GitHub call other than reading the issue, and no stored plan.
"""

import logging
import uuid
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.ask_flow import citations_out
from app.api.github_http import github_http_error
from app.api.llm_http import llm_http_error
from app.core.config import Settings
from app.db.models import EMBEDDING_COLUMN_DIMENSIONS, GithubInstallation, Issue, Repository
from app.schemas import IssuePlanOut, IssuePlanStep
from app.services.github.client import GitHubClient, GitHubError
from app.services.indexing.retrieval import Retriever, file_list, search_hits
from app.services.limits import enforce_org_daily, enforce_user_rate
from app.services.llm import CallContext, LLMError, LLMService
from app.services.planning.plan import (
    IssueText,
    plan_issue,
    safe_issue_body,
    safe_issue_title,
    search_text,
)
from app.services.tasks import TaskTarget, recorded_task

logger = logging.getLogger(__name__)

FEATURE = "issue_plan"


def _issue_in_org(
    db: Session, org_id: uuid.UUID, issue_id: uuid.UUID
) -> tuple[Issue, Repository, GithubInstallation]:
    row = db.execute(
        select(Issue, Repository, GithubInstallation)
        .join(Repository, Repository.id == Issue.repo_id)
        .join(GithubInstallation, GithubInstallation.id == Repository.installation_id)
        .where(Issue.id == issue_id, GithubInstallation.org_id == org_id)
    ).first()
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Issue not found")
    return row[0], row[1], row[2]


def _read_issue(
    github: GitHubClient, installation: GithubInstallation, repo: Repository, issue: Issue
) -> dict[str, Any]:
    """The issue as GitHub has it now (its description isn't stored). Read-only."""
    try:
        data = github.installation_get(
            installation.installation_id, f"/repos/{repo.full_name}/issues/{issue.number}"
        )
    except GitHubError as exc:
        raise github_http_error(
            exc, "GitHub no longer shows this issue (it may be deleted, or issues are turned off)"
        ) from exc
    if not isinstance(data, dict):
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "GitHub returned an unexpected answer")
    return data


def run_issue_plan(
    *,
    db: Session,
    org_id: uuid.UUID,
    user_id: uuid.UUID,
    settings: Settings,
    llm: LLMService,
    retrieve: Retriever,
    github: GitHubClient,
    issue_id: uuid.UUID,
) -> IssuePlanOut:
    if retrieve is search_hits and db.get_bind().dialect.name != "postgresql":
        raise HTTPException(
            status.HTTP_501_NOT_IMPLEMENTED, "Planning issues needs PostgreSQL with pgvector"
        )
    if llm.embedding_model is None:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, "Embeddings are not configured on the server"
        )
    issue, repo, installation = _issue_in_org(db, org_id, issue_id)
    # Take the usage slots before anything that costs: the GitHub read and both AI calls.
    enforce_user_rate(db, user_id, FEATURE, settings.issue_plan_rate_limit_per_minute, what="plans")
    enforce_org_daily(db, settings, org_id)
    target = TaskTarget(
        kind="issue_plan",
        repository_id=repo.id,
        repository=repo.full_name,
        issue_id=issue.id,
        issue_number=issue.number,
    )
    with recorded_task(db, org_id=org_id, user_id=user_id, target=target) as task:
        data = _read_issue(github, installation, repo, issue)
        raw_title = data.get("title")
        raw_body = data.get("body")
        title = issue.title
        if isinstance(raw_title, str) and raw_title.strip():
            title = raw_title.strip()
        title, title_withheld = safe_issue_title(title)  # checked whole, then cut
        title = title[:300]
        body, withheld = safe_issue_body(
            raw_body if isinstance(raw_body, str) else "", settings.issue_plan_max_body_chars
        )
        withheld += title_withheld
        text = IssueText(repository=repo.full_name, number=issue.number, title=title, body=body)
        ctx = CallContext(feature=FEATURE, org_id=org_id, user_id=user_id)

        try:
            embedded = llm.embed([search_text(text)], "query", ctx)
        except LLMError as exc:
            raise llm_http_error(exc) from exc
        vector = embedded.vectors[0]
        if len(vector) != EMBEDDING_COLUMN_DIMENSIONS:
            raise HTTPException(
                status.HTTP_502_BAD_GATEWAY,
                "The embedding model returned an unexpected vector size",
            )
        hits = retrieve(
            db, org_id, vector, repo.id, settings.ask_top_k, settings.ask_max_chunks_per_file
        )
        if not hits:
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                f"{repo.full_name} isn't indexed yet. Index it first, then plan this issue.",
            )

        try:
            plan = plan_issue(
                llm,
                text,
                hits,
                file_list(db, org_id, repo.id),
                ctx,
                max_context_chars=settings.ask_max_context_chars,
                max_output_tokens=settings.issue_plan_max_output_tokens,
                withheld_lines=withheld,
            )
        except LLMError as exc:
            logger.warning("Issue plan failed: %s", exc.code)
            raise llm_http_error(exc) from exc

        out = IssuePlanOut(
            issue_id=issue.id,
            repository=repo.full_name,
            number=issue.number,
            title=title,
            html_url=issue.html_url,
            summary=plan.summary,
            steps=[IssuePlanStep(title=s.title, detail=s.detail) for s in plan.steps],
            risks=plan.risks,
            open_questions=plan.open_questions,
            confidence=plan.confidence,
            citations=citations_out(db, org_id, plan.citations),
            sources_considered=plan.sources_considered,
            withheld_lines=plan.withheld_lines,
            model=plan.model,
            input_tokens=plan.usage.input_tokens,
            output_tokens=plan.usage.output_tokens,
        )
        task.finish(
            model=out.model,
            input_tokens=out.input_tokens,
            output_tokens=out.output_tokens,
            confidence=out.confidence,
            items=len(out.steps),
        )
    return out
