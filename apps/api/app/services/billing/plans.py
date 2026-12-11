"""What each plan allows, and which plan a workspace is on.

Limits apply only when billing is on (BILLING_PROVIDER=paddle). With billing off, as on a
self-hosted install, nothing here limits anyone and the older global settings apply as before.

A workspace is on a paid plan while its subscription is active, trialing or past due (Paddle is
still retrying the payment). Paused, cancelled or no subscription means Free. A cancellation
takes effect at the end of the paid period: Paddle keeps the subscription active until then.
"""

import uuid
from dataclasses import dataclass
from typing import Literal

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.db.models import (
    GithubInstallation,
    Membership,
    Organization,
    Repository,
    RepositoryIndex,
    Subscription,
)

PlanName = Literal["free", "starter", "team"]
PaidPlan = Literal["starter", "team"]
Interval = Literal["month", "year"]

PLANS: tuple[PlanName, ...] = ("free", "starter", "team")
PAID_PLANS: tuple[PaidPlan, ...] = ("starter", "team")
ENTITLED_STATUSES = frozenset({"active", "trialing", "past_due"})


@dataclass(frozen=True)
class Limits:
    members: int
    repos: int  # repositories that may be indexed
    daily_tokens: int
    daily_requests: int


def billing_on(settings: Settings) -> bool:
    return settings.billing_provider == "paddle"


def limits_for(settings: Settings, plan: PlanName) -> Limits:
    return Limits(
        members=getattr(settings, f"plan_{plan}_members"),
        repos=getattr(settings, f"plan_{plan}_repos"),
        daily_tokens=getattr(settings, f"plan_{plan}_daily_tokens"),
        daily_requests=getattr(settings, f"plan_{plan}_daily_requests"),
    )


def price_id(settings: Settings, plan: PaidPlan, interval: Interval) -> str | None:
    value: str | None = getattr(
        settings, f"paddle_price_{plan}_{'monthly' if interval == 'month' else 'yearly'}"
    )
    return value or None


def plan_for_price(settings: Settings, price: str) -> tuple[PaidPlan, Interval] | None:
    """Which plan a Paddle price id belongs to, from the configured price ids."""
    for plan in PAID_PLANS:
        for interval in ("month", "year"):
            if price and price_id(settings, plan, interval) == price:
                return plan, interval
    return None


def entitled(sub: Subscription | None) -> bool:
    return sub is not None and sub.status in ENTITLED_STATUSES


def current_plan(db: Session, org_id: uuid.UUID) -> PlanName:
    sub = db.get(Subscription, org_id)
    if not entitled(sub):
        return "free"
    assert sub is not None
    plan = sub.plan
    return plan if plan in PAID_PLANS else "free"


def org_limits(db: Session, settings: Settings, org_id: uuid.UUID) -> Limits | None:
    """This workspace's limits, or None when billing is off (no plan limits at all)."""
    if not billing_on(settings):
        return None
    return limits_for(settings, current_plan(db, org_id))


def _plan_limit(message: str) -> HTTPException:
    """402: the plan doesn't allow it. The web app shows the message and points to Settings."""
    return HTTPException(status.HTTP_402_PAYMENT_REQUIRED, message)


def _lock_org(db: Session, org_id: uuid.UUID) -> None:
    """Serialize limit checks for one workspace: two requests at once can't both see room for the
    last seat or repository. Held until the caller's transaction commits."""
    db.execute(select(Organization.id).where(Organization.id == org_id).with_for_update())


def member_count(db: Session, org_id: uuid.UUID) -> int:
    return db.scalar(select(func.count()).where(Membership.org_id == org_id)) or 0


def indexed_repo_count(db: Session, org_id: uuid.UUID) -> int:
    return (
        db.scalar(
            select(func.count())
            .select_from(RepositoryIndex)
            .join(Repository, Repository.id == RepositoryIndex.repo_id)
            .join(GithubInstallation, GithubInstallation.id == Repository.installation_id)
            .where(GithubInstallation.org_id == org_id)
        )
        or 0
    )


def check_member_room(
    db: Session,
    settings: Settings,
    org_id: uuid.UUID,
    *,
    accepting: uuid.UUID | None = None,
) -> None:
    """Raise 402 when the plan's member limit is reached. Pending invitations hold a place, so
    inviting can't get round the limit. Call before inviting (in the transaction that saves the
    invitation), and when an invitation is accepted, passing its id as `accepting`: its own place
    is the one being taken."""
    from app.services.invitations import pending_count  # imports email; keep this module light

    limits = org_limits(db, settings, org_id)
    if limits is None:
        return
    _lock_org(db, org_id)
    taken = member_count(db, org_id) + pending_count(db, org_id, exclude=accepting)
    if taken >= limits.members:
        raise _plan_limit(
            f"Your plan allows {limits.members} members, counting pending invitations. Upgrade "
            "the workspace's plan in Settings, or withdraw an invitation, to add more."
        )


def check_repo_room(
    db: Session, settings: Settings, org_id: uuid.UUID, repo_id: uuid.UUID
) -> None:
    """Raise 402 when indexing this repository would pass the plan's repository limit. A
    repository indexed before (even on a bigger plan) can always be indexed again."""
    limits = org_limits(db, settings, org_id)
    if limits is None or db.get(RepositoryIndex, repo_id) is not None:
        return
    _lock_org(db, org_id)
    if indexed_repo_count(db, org_id) >= limits.repos:
        raise _plan_limit(
            f"Your plan allows {limits.repos} indexed "
            f"{'repository' if limits.repos == 1 else 'repositories'}. Upgrade the workspace's "
            "plan in Settings to index more."
        )
