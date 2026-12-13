"""Automatic reviews (docs/REVIEWS.md): a GitHub pull request event on a repository whose admin
turned automatic reviews on reserves a review, in the same transaction as the webhook delivery.

The review is the same as one a person starts: read-only, stored here, never posted to GitHub.
It takes a slot from the workspace's daily AI cap (there is no person, so no per-person rate).
New commits replace a review still running on the old ones; a review still waiting in the queue
reads the latest code when it starts, so nothing new is needed for it.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.db.models import PullRequest, PullRequestReview, Repository
from app.services.audit import record_audit
from app.services.job_control import cancel_job
from app.services.limits import enforce_org_daily
from app.services.llm.workspace import ai_setup
from app.services.review.pipeline import (
    is_active,
    is_current,
    latest_review,
    lock_pull_request,
    request_review,
)

# GitHub pull_request actions that mean "there is new code to review".
TRIGGERS = frozenset({"opened", "reopened", "ready_for_review", "synchronize"})


@dataclass(frozen=True)
class Reserved:
    """A review reserved for queueing once the webhook's transaction has committed."""

    review_id: uuid.UUID
    run_id: uuid.UUID


def _missed_commit(latest: PullRequestReview, pr: PullRequest) -> bool:
    """The newest commit we know of isn't the one reviewed: the event that brought it, such as a
    label, starts no review, so this late one has to. A review that has no commit yet will read
    the newest."""
    return None not in (latest.head_sha, pr.head_sha) and latest.head_sha != pr.head_sha


def consider(
    db: Session,
    settings: Settings,
    *,
    org_id: uuid.UUID,
    repo: Repository,
    pr: PullRequest,
    action: str,
    head_sha: str | None = None,
    late_event: bool = False,
) -> tuple[str, Reserved | None]:
    """Decide whether this event starts a review. `head_sha` is the pull request's newest commit
    according to the event, or None when the event doesn't say (or is an old one arriving late).
    Returns a short outcome for the delivery log and, when a review was reserved, what to queue
    after commit. Never raises for a refusal: the event itself is still recorded."""
    if action not in TRIGGERS or not repo.auto_review:
        return "", None  # the usual case: nothing to add to the delivery's outcome
    if pr.state != "open" or pr.draft:
        return "automatic review skipped: draft or closed", None
    if not ai_setup(db, settings, org_id).ready:
        return "automatic review skipped: AI is not set up", None

    # Decide first, without changing anything: a refused AI slot must leave no trace.
    now = datetime.now(UTC)
    lock_pull_request(db, pr)
    latest = latest_review(db, pr)
    if late_event and latest is not None and not _missed_commit(latest, pr):
        return "automatic review skipped: late event", None
    replace = False
    # The commit decides. GitHub's updated_at also moves when nothing but a label changed, and has
    # one-second steps; it is only the fallback for when a commit isn't known.
    same_code = latest is not None and (
        latest.head_sha == head_sha if head_sha and latest.head_sha else is_current(latest, pr)
    )
    if latest is not None and is_active(latest, now):
        if latest.status == "queued":
            if not is_current(latest, pr):
                # Not started yet, so it will read the latest code anyway.
                latest.pr_updated_at = pr.gh_updated_at
            return "automatic review already waiting", None
        if same_code:
            latest.pr_updated_at = pr.gh_updated_at  # so it isn't shown as out of date
            return "automatic review not needed (active)", None
        replace = True  # running on code that is no longer the pull request's
    elif latest is not None and latest.status == "ready" and same_code:
        latest.pr_updated_at = pr.gh_updated_at
        return "automatic review not needed (cached)", None

    try:
        enforce_org_daily(db, settings, org_id)
    except HTTPException:
        return "automatic review skipped: daily AI cap reached", None

    replaced = False
    if replace and latest is not None:
        outcome = cancel_job(db, PullRequestReview, PullRequestReview.id, latest.id)
        replaced = outcome == "cancelled"
    request = request_review(
        db,
        pr,
        None,
        force=True,  # decided above, by commit
        automatic=True,
        commit=False,  # it commits with the webhook delivery
        audit=lambda: record_audit(
            db,
            org_id=org_id,
            actor_id=None,
            action="review.auto_requested",
            target_type="pull_request",
            target_id=pr.id,
            details={"number": pr.number, "trigger": action, "replaced": replaced},
        ),
    )
    if request.outcome != "created":  # only if another delivery got there in between
        return f"automatic review not needed ({request.outcome})", None
    assert request.review.run_id is not None
    return "automatic review queued", Reserved(request.review.id, request.review.run_id)
