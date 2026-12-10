"""Task history: a row for each issue plan, test draft or documentation draft that ran.

A task counts as run once its usage slots are taken (docs/TASK_HISTORY.md). The row says what ran,
on which repository and file or issue, who ran it, when, and how it went. It never holds the plan
or draft, code, a prompt or a reply. When a task fails, the row keeps the API's own message for
the failure, which never contains provider details (`app/api/llm_http.py`).

Losing a history row must never break the feature: a failure to save one is logged and skipped.
"""

import logging
import time
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.db.models import AiTask

logger = logging.getLogger(__name__)

MAX_ERROR_CHARS = 300
UNEXPECTED = "Something went wrong on the server."


@dataclass(frozen=True)
class TaskTarget:
    kind: str  # one of models.TASK_KINDS
    repository_id: uuid.UUID
    repository: str
    path: str | None = None
    issue_id: uuid.UUID | None = None
    issue_number: int | None = None


@dataclass
class TaskResult:
    """Filled in by the task when it finishes; left empty when it fails."""

    model: str | None = None
    input_tokens: int = 0
    output_tokens: int = 0
    confidence: str | None = None
    items: int | None = None

    def finish(
        self,
        *,
        model: str,
        input_tokens: int,
        output_tokens: int,
        confidence: str | None,
        items: int,
    ) -> None:
        self.model = model
        self.input_tokens = input_tokens
        self.output_tokens = output_tokens
        self.confidence = confidence
        self.items = items


def failure_text(exc: BaseException) -> str:
    """What the history says about a failure: the API's own message, or a generic line."""
    if isinstance(exc, HTTPException) and isinstance(exc.detail, str) and exc.detail.strip():
        return " ".join(exc.detail.split())[:MAX_ERROR_CHARS]
    return UNEXPECTED


@contextmanager
def recorded_task(
    db: Session, *, org_id: uuid.UUID, user_id: uuid.UUID, target: TaskTarget
) -> Iterator[TaskResult]:
    """Run a task and add it to the history, done or failed. Exceptions are re-raised."""
    started = time.monotonic()
    result = TaskResult()
    try:
        yield result
    except BaseException as exc:
        _save(db, org_id, user_id, target, started, result, failure_text(exc))
        raise
    _save(db, org_id, user_id, target, started, result, None)


def _save(
    db: Session,
    org_id: uuid.UUID,
    user_id: uuid.UUID,
    target: TaskTarget,
    started: float,
    result: TaskResult,
    error: str | None,
) -> None:
    try:
        # The flows only read through this session, so nothing of theirs is lost by starting clean.
        db.rollback()
        db.add(
            AiTask(
                org_id=org_id,
                user_id=user_id,
                kind=target.kind,
                repository_id=target.repository_id,
                repository=target.repository[:200],
                path=target.path,
                issue_id=target.issue_id,
                issue_number=target.issue_number,
                status="failed" if error is not None else "done",
                error=error,
                confidence=result.confidence if error is None else None,
                items=result.items if error is None else None,
                model=result.model[:100] if result.model and error is None else None,
                input_tokens=result.input_tokens if error is None else 0,
                output_tokens=result.output_tokens if error is None else 0,
                duration_ms=int((time.monotonic() - started) * 1000),
            )
        )
        db.commit()
    except Exception:
        db.rollback()
        logger.exception("Could not save a task history row")
