import re
import secrets
import uuid

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.roles import Role, rank
from app.db.models import Membership, Organization, Team, TeamMember, User
from app.db.tenancy import set_org


def slugify(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return (slug or "org")[:90]


def create_org(db: Session, user: User, name: str) -> Organization:
    # A slug is unique across every organization, but another organization's row is invisible to
    # this request (row-level security), so we cannot look first. We try, and let the unique index
    # say no: a taken slug undoes only that insert (a SAVEPOINT) and we try a suffixed one.
    base = slugify(name)
    for attempt in range(6):
        slug = base if attempt == 0 else f"{base}-{secrets.token_hex(2)}"
        org = Organization(name=name, slug=slug, created_by=user.id)
        try:
            with db.begin_nested():
                db.add(org)
                db.flush()
            break
        except IntegrityError:
            continue
    else:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "Could not find a free address for that name. Try another."
        )
    # The creator is the new organization's first owner, so the rest of this request (its
    # membership, its audit entry) may act inside it.
    set_org(db, org.id)
    db.add(Membership(org_id=org.id, user_id=user.id, role=Role.owner.value))
    db.flush()
    return org


def owner_count(db: Session, org_id: uuid.UUID) -> int:
    return (
        db.scalar(
            select(func.count())
            .select_from(Membership)
            .where(Membership.org_id == org_id, Membership.role == Role.owner.value)
        )
        or 0
    )


def check_can_manage(
    actor_role: Role, target_current: Role | None, target_new: Role | None
) -> None:
    """Who may add, change or remove members.

    Owners can do anything. Admins can only touch members below admin level, and can only
    grant member or viewer. Everyone else can't manage members.
    """
    if actor_role == Role.owner:
        return
    if actor_role == Role.admin:
        too_high_now = target_current is not None and rank(target_current) >= rank(Role.admin)
        too_high_new = target_new is not None and rank(target_new) >= rank(Role.admin)
        if too_high_now or too_high_new:
            raise HTTPException(
                status.HTTP_403_FORBIDDEN, "Only an owner can manage admins and owners"
            )
        return
    raise HTTPException(status.HTTP_403_FORBIDDEN, "Requires admin role")


def guard_last_owner(
    db: Session, org_id: uuid.UUID, target_current: Role, target_new: Role | None
) -> None:
    """An organization must always keep at least one owner."""
    losing_owner = target_current == Role.owner and target_new != Role.owner
    if losing_owner and owner_count(db, org_id) <= 1:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "An organization must keep at least one owner"
        )


def remove_member(db: Session, org_id: uuid.UUID, membership: Membership) -> None:
    team_ids = select(Team.id).where(Team.org_id == org_id)
    for tm in db.scalars(
        select(TeamMember).where(
            TeamMember.user_id == membership.user_id, TeamMember.team_id.in_(team_ids)
        )
    ):
        db.delete(tm)
    db.delete(membership)
