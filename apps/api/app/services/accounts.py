"""Deleting one's own account (docs/PRIVACY.md).

Everything kept about a person goes in one transaction, and their sign-in at Supabase with it: if
Supabase refuses, nothing is deleted. What belongs to other people stays: the workspaces they share
keep their history, without a name or an address.
"""

import logging
import uuid
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Literal

import httpx
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.roles import Role
from app.db.models import (
    AuditLog,
    DeletedAccount,
    Invitation,
    Membership,
    Organization,
    RateCounter,
    Subscription,
    User,
)
from app.db.tenancy import act_for_own_account
from app.services.audit import record_audit
from app.services.billing.plans import entitled

logger = logging.getLogger(__name__)

# Longer than any token Supabase hands out (a week at most): see `is_deleted`.
REMEMBER = timedelta(days=7)
SUPABASE_TIMEOUT_SECONDS = 10

Reason = Literal["only_owner", "paid_plan"]


@dataclass
class Outlook:
    """What deleting the account means for each workspace the person is in."""

    deletes: list[Organization] = field(default_factory=list)  # nobody else is in them
    leaves: list[Organization] = field(default_factory=list)
    blocked: list[tuple[Organization, Reason]] = field(default_factory=list)


def outlook(db: Session, user_id: uuid.UUID, *, lock: bool = False) -> Outlook:
    """`lock` holds the memberships, so that two owners who leave at the same moment, or one whose
    role is being changed, can't leave a workspace without an owner."""
    act_for_own_account(db)
    mine = select(Membership.org_id).where(Membership.user_id == user_id)
    query = (
        select(Membership)
        .where(Membership.org_id.in_(mine))
        .order_by(Membership.org_id, Membership.user_id)
        .execution_options(populate_existing=True)
    )
    members: dict[uuid.UUID, list[Membership]] = {}
    for m in db.scalars(query.with_for_update(of=Membership) if lock else query):
        members.setdefault(m.org_id, []).append(m)
    plans = {
        s.org_id: s for s in db.scalars(select(Subscription).where(Subscription.org_id.in_(mine)))
    }

    found = Outlook()
    orgs = select(Organization).where(Organization.id.in_(mine)).order_by(Organization.name)
    for org in db.scalars(orgs.order_by(Organization.id)):
        others = [m for m in members.get(org.id, []) if m.user_id != user_id]
        plan = plans.get(org.id)
        if others and not any(m.role == Role.owner.value for m in others):
            found.blocked.append((org, "only_owner"))
        elif others:
            found.leaves.append(org)
        elif entitled(plan) and plan is not None and plan.cancel_at is None:
            found.blocked.append((org, "paid_plan"))  # Paddle would go on charging for it
        else:
            found.deletes.append(org)
    return found


def forget(db: Session, user: User, found: Outlook) -> None:
    """Delete the person's data. Nothing is committed: the caller does that once Supabase agreed."""
    user_id, email = user.id, user.email
    for org in found.deletes:
        record_audit(
            db, org_id=org.id, actor_id=user_id, action="org.deleted",
            target_type="organization", target_id=org.id, persist=False,
        )  # fmt: skip
    for org in found.leaves:
        record_audit(
            db, org_id=org.id, actor_id=None, action="member.account_deleted", target_type="user"
        )
    _delete_orgs(db, [o.id for o in found.deletes])
    # Entries keep the address of whoever they are about, also in workspaces left long ago.
    about = AuditLog.details["email"].as_string()
    for entry in db.scalars(select(AuditLog).where(func.lower(about) == email.lower())):
        entry.details = {k: v for k, v in (entry.details or {}).items() if k != "email"}
    db.flush()
    db.execute(delete(Invitation).where(func.lower(Invitation.email) == email.lower()))
    db.execute(delete(RateCounter).where(RateCounter.key.startswith(f"user:{user_id}:")))
    db.expunge(user)
    db.execute(delete(User).where(User.id == user_id))  # memberships and conversations go with it
    now = datetime.now(UTC)
    db.execute(delete(DeletedAccount).where(DeletedAccount.deleted_at < now - REMEMBER))
    db.add(DeletedAccount(user_id=user_id, deleted_at=now))
    db.flush()


def _delete_orgs(db: Session, org_ids: Sequence[uuid.UUID]) -> None:
    if org_ids:
        db.execute(
            delete(Organization)
            .where(Organization.id.in_(org_ids))
            .execution_options(synchronize_session=False)
        )


def is_deleted(db: Session, user_id: uuid.UUID) -> bool:
    """A token stays valid until it expires, even when its account is gone. Without this, a window
    that was left open would make the account again."""
    return db.get(DeletedAccount, user_id) is not None


# ---------- the sign-in at Supabase ----------


class SignInNotSetUp(Exception):
    """This server can't delete sign-ins: a setting or the function at Supabase is missing."""


class SignInNotDeleted(Exception):
    """Supabase didn't do it. Nothing may be deleted here either."""


class SignIns:
    """Deletes a person's sign-in, as that person: with their own token, through a function that
    only ever deletes its caller (infra/supabase/delete_own_account.sql)."""

    def __init__(self, settings: Settings, transport: httpx.BaseTransport | None = None) -> None:
        self._url = (settings.supabase_url or "").strip().rstrip("/")
        own = (settings.supabase_publishable_key or "").strip()
        self._key = own or (settings.next_public_supabase_publishable_key or "").strip()
        self._transport = transport

    @property
    def available(self) -> bool:
        return bool(self._url and self._key)

    def delete_own(self, token: str) -> None:
        if not self.available:
            raise SignInNotSetUp
        try:
            with httpx.Client(
                timeout=SUPABASE_TIMEOUT_SECONDS, transport=self._transport
            ) as client:
                answer = client.post(
                    f"{self._url}/rest/v1/rpc/delete_own_account",
                    headers={"apikey": self._key, "Authorization": f"Bearer {token}"},
                    json={},
                )
        except httpx.HTTPError as exc:
            logger.warning(
                "Supabase could not be reached to delete a sign-in: %s", type(exc).__name__
            )
            raise SignInNotDeleted from exc
        if answer.status_code == 404:
            logger.error("The function delete_own_account is missing at Supabase (docs/PRIVACY.md)")
            raise SignInNotSetUp
        if not answer.is_success:
            logger.error("Supabase did not delete a sign-in: status %s", answer.status_code)
            raise SignInNotDeleted
