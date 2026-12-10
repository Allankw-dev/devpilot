"""Task history (`GET /orgs/{org_id}/tasks`): the plans and drafts that ran in a workspace.

Read-only; rows are written by the plan and draft flows (`app/services/tasks.py`). Every member can
read it, viewers included: it holds who ran what and when, never a plan, a draft or code.
"""

import uuid
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, status
from sqlalchemy import and_, or_, select

from app.api.deps import AnyMember, DbSession
from app.db.models import AiTask, Issue, User
from app.schemas import TaskKind, TaskOut, TaskPage

router = APIRouter(tags=["tasks"])


@router.get("/orgs/{org_id}/tasks", response_model=TaskPage)
def list_tasks(
    ctx: AnyMember,
    db: DbSession,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    before: Annotated[
        uuid.UUID | None, Query(description="`next_before` from the previous page")
    ] = None,
    kind: Annotated[TaskKind | None, Query(description="Only this kind of task")] = None,
    repository_id: Annotated[uuid.UUID | None, Query(description="Only this repository")] = None,
    mine: Annotated[bool, Query(description="Only tasks you ran")] = False,
    failed: Annotated[bool, Query(description="Only tasks that failed")] = False,
) -> TaskPage:
    """The plans and drafts that ran in this organization, newest first."""
    query = (
        select(AiTask, User, Issue)
        .outerjoin(User, User.id == AiTask.user_id)
        .outerjoin(Issue, Issue.id == AiTask.issue_id)
        .where(AiTask.org_id == ctx.org.id)
    )
    if kind is not None:
        query = query.where(AiTask.kind == kind)
    if repository_id is not None:
        query = query.where(AiTask.repository_id == repository_id)
    if mine:
        query = query.where(AiTask.user_id == ctx.user.id)
    if failed:
        query = query.where(AiTask.status == "failed")
    if before is not None:
        cursor = db.scalar(select(AiTask).where(AiTask.id == before, AiTask.org_id == ctx.org.id))
        if cursor is None:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Unknown page marker")
        query = query.where(
            or_(
                AiTask.created_at < cursor.created_at,
                and_(AiTask.created_at == cursor.created_at, AiTask.id < cursor.id),
            )
        )
    rows = db.execute(
        query.order_by(AiTask.created_at.desc(), AiTask.id.desc()).limit(limit + 1)
    ).all()

    page = rows[:limit]
    return TaskPage(
        items=[
            TaskOut(
                id=task.id,
                kind=task.kind,  # the table's check constraint keeps it valid
                status=task.status,
                error=task.error,
                repository_id=task.repository_id,
                repository=task.repository,
                path=task.path,
                issue_id=task.issue_id,
                issue_number=task.issue_number,
                issue_title=issue.title if issue else None,
                user_id=task.user_id,
                user_name=user.display_name if user else None,
                user_email=user.email if user else None,
                confidence=task.confidence,
                items=task.items,
                model=task.model,
                input_tokens=task.input_tokens,
                output_tokens=task.output_tokens,
                duration_ms=task.duration_ms,
                created_at=task.created_at,
            )
            for task, user, issue in page
        ],
        next_before=page[-1][0].id if len(rows) > limit else None,
    )
