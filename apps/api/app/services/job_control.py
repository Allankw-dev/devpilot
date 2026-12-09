"""Cancelling background jobs.

Indexing a repository, reviewing a pull request and analyzing a failed CI run are all the same
shape of job: one row with a `status` (queued, running, ready, failed, cancelled), the `run_id`
of the worker run that owns it, and a heartbeat. This module is the one place that knows how to
cancel such a row and how a worker notices it was cancelled.

How it stays correct with several workers and at-least-once delivery:

- Cancelling is one conditional UPDATE: it only touches a row that is still queued or running,
  so it can never undo a job that has already finished, and two cancels cannot both "win".
- It clears `run_id`. A worker that picks up the queued message later finds that it no longer
  owns the row and does nothing, so there is no need to revoke anything in Redis.
- A worker that is already running checks `ensure_owned` between steps (before it spends tokens,
  and again before it saves results). If the row is no longer its own it raises `JobCancelled`
  and writes nothing.
- The last check before saving locks the row (`FOR UPDATE` on PostgreSQL), so a cancel cannot
  slip in between "still mine" and "saved". Whichever comes second finds the row changed: a
  cancel arriving after the save gets "finished", never a half-saved result.
"""

from datetime import UTC, datetime
from typing import Any, Literal, cast

from sqlalchemy import select, update
from sqlalchemy.engine import CursorResult
from sqlalchemy.orm import Session

CancelOutcome = Literal["cancelled", "already_cancelled", "finished"]

ACTIVE = ("queued", "running")


class JobCancelled(Exception):
    """The job was cancelled (or taken over) while it was running. Stop and save nothing."""


def cancel_job(db: Session, model: Any, key: Any, value: object) -> CancelOutcome:
    """Cancel the job whose row has `key == value`.

    "cancelled": it was queued or running and is now cancelled.
    "already_cancelled": it had been cancelled before (a repeated click is harmless).
    "finished": it had already succeeded or failed (or the row is gone), so there is nothing to
    cancel and nothing was changed.

    It does not commit: the caller writes the audit entry and commits both together, so a cancel
    is never saved without its record. Until then the row stays locked, so commit promptly.
    """
    now = datetime.now(UTC)
    result = cast(
        CursorResult[Any],
        db.execute(
            update(model)
            .where(key == value, model.status.in_(ACTIVE))
            .values(status="cancelled", run_id=None, error=None, finished_at=now, heartbeat_at=now)
            .execution_options(synchronize_session=False)
        ),
    )
    if result.rowcount == 1:
        return "cancelled"
    current = db.execute(select(model.status).where(key == value)).scalar_one_or_none()
    return "already_cancelled" if current == "cancelled" else "finished"


def ensure_owned(
    db: Session, model: Any, key: Any, value: object, run_id: object, *, lock: bool = False
) -> None:
    """Raise JobCancelled unless this worker run still owns a running job.

    Call it before an expensive step, and with `lock=True` right before saving results: the row
    then stays locked until the caller commits, so a cancel cannot land in between.
    """
    stmt = select(model.status, model.run_id).where(key == value)
    if lock:
        stmt = stmt.with_for_update()
    row = db.execute(stmt).one_or_none()
    if row is None or row.status != "running" or row.run_id != run_id:
        raise JobCancelled()
