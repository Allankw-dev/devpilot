"""Which organization a background job's work belongs to, so the job can act inside it.

A worker has no signed-in user, so its sessions start in system mode, which row-level security
lets through everywhere. That is needed for the claim (the job does not know whose work it is
until it has read its own row), and for nothing after it. So each job, right after a successful
claim, looks up its organization here and calls `act_for`: from then on a missing filter in the
job returns nothing from another organization instead of its rows.

Each lookup follows the same chain of foreign keys that the policies follow (see
`app.db.tenancy`), up to the GitHub installation, which carries `org_id`. It returns None when a
link is gone; the job then stays as it is and fails on its own "no longer connected" check.
"""

import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import (
    CiAnalysis,
    GithubInstallation,
    PullRequest,
    PullRequestReview,
    Repository,
    WorkflowRun,
)
from app.db.tenancy import act_for_org


def org_of_installation(db: Session, installation_pk: Any) -> uuid.UUID | None:
    return db.scalar(
        select(GithubInstallation.org_id).where(GithubInstallation.id == installation_pk)
    )


def org_of_repository(db: Session, repo_id: Any) -> uuid.UUID | None:
    return db.scalar(
        select(GithubInstallation.org_id)
        .join(Repository, Repository.installation_id == GithubInstallation.id)
        .where(Repository.id == repo_id)
    )


def org_of_review(db: Session, review_id: Any) -> uuid.UUID | None:
    return db.scalar(
        select(GithubInstallation.org_id)
        .join(Repository, Repository.installation_id == GithubInstallation.id)
        .join(PullRequest, PullRequest.repo_id == Repository.id)
        .join(PullRequestReview, PullRequestReview.pr_id == PullRequest.id)
        .where(PullRequestReview.id == review_id)
    )


def org_of_analysis(db: Session, analysis_id: Any) -> uuid.UUID | None:
    return db.scalar(
        select(GithubInstallation.org_id)
        .join(Repository, Repository.installation_id == GithubInstallation.id)
        .join(WorkflowRun, WorkflowRun.repo_id == Repository.id)
        .join(CiAnalysis, CiAnalysis.workflow_run_id == WorkflowRun.id)
        .where(CiAnalysis.id == analysis_id)
    )


def act_for(db: Session, org_id: uuid.UUID | None) -> None:
    """Act for `org_id` from here on. None (the work is no longer connected to an organization)
    changes nothing, so the job can still record its own failure."""
    if org_id is not None:
        act_for_org(db, org_id)
