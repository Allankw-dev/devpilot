"""Inviting people to a workspace and accepting (docs/INVITATIONS.md).

Everyone joins by invitation, so nobody is put into a workspace without agreeing to it, and a
mistyped address adds no stranger. An admin invites an email address with a role; the person signs
in (or signs up) with that address and accepts through the link.
"""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import ColumnElement, and_, select
from sqlalchemy.exc import IntegrityError

from app.api.deps import AdminCtx, CurrentUser, DbSession, PageSize, PageStart
from app.core.config import Settings, get_settings
from app.core.roles import Role
from app.db.models import Invitation, Membership, Organization, User
from app.db.tenancy import set_org
from app.schemas import (
    InvitationAccept,
    InvitationAccepted,
    InvitationCreate,
    InvitationCreated,
    InvitationOut,
)
from app.services import orgs as org_service
from app.services.audit import record_audit
from app.services.billing.plans import check_member_room
from app.services.email import EmailError, Mailer, get_mailer
from app.services.invitations import (
    aware,
    hash_token,
    invitation_link,
    invitation_message,
    is_pending,
    new_token,
)
from app.services.limits import DAY, enforce, enforce_user_rate

router = APIRouter(tags=["invitations"])

SettingsDep = Annotated[Settings, Depends(get_settings)]


def get_mailer_dep(settings: SettingsDep) -> Mailer | None:
    """The configured mailer, or None. Tests replace this."""
    return get_mailer(settings)


MailerDep = Annotated[Mailer | None, Depends(get_mailer_dep)]


def _out(inv: Invitation, now: datetime) -> InvitationOut:
    inviter = inv.inviter
    return InvitationOut(
        id=inv.id,
        email=inv.email,
        role=Role(inv.role),
        invited_by=(inviter.display_name or inviter.email) if inviter is not None else None,
        created_at=inv.created_at,
        expires_at=inv.expires_at,
        expired=aware(inv.expires_at) <= now,
    )


def _open(org_id: uuid.UUID) -> ColumnElement[bool]:
    """Not yet accepted or withdrawn (an expired one is still open: inviting again renews it)."""
    return and_(
        Invitation.org_id == org_id,
        Invitation.accepted_at.is_(None),
        Invitation.revoked_at.is_(None),
    )


@router.get("/orgs/{org_id}/invitations", response_model=list[InvitationOut])
def list_invitations(
    ctx: AdminCtx, db: DbSession, limit: PageSize = 100, offset: PageStart = 0
) -> list[InvitationOut]:
    """Invitations not yet accepted or withdrawn, newest first (expired ones included, marked)."""
    now = datetime.now(UTC)
    rows = db.scalars(
        select(Invitation)
        .where(_open(ctx.org.id))
        .order_by(Invitation.created_at.desc(), Invitation.id)
        .limit(limit)
        .offset(offset)
    ).all()
    return [_out(inv, now) for inv in rows]


@router.post(
    "/orgs/{org_id}/invitations",
    response_model=InvitationCreated,
    status_code=status.HTTP_201_CREATED,
)
def invite(
    body: InvitationCreate,
    ctx: AdminCtx,
    db: DbSession,
    settings: SettingsDep,
    mailer: MailerDep,
) -> InvitationCreated:
    """Invite an email address, or invite it again: a pending invitation to the same address gets
    a new link, role and expiry, and the old link stops working."""
    org_service.check_can_manage(ctx.role, None, body.role)
    enforce_user_rate(
        db, ctx.user.id, "invite", settings.invite_rate_limit_per_minute, what="invitations"
    )
    enforce(
        db,
        f"org:{ctx.org.id}:invites",
        settings.invite_org_daily_limit,
        DAY,
        "This workspace has sent a lot of invitations today. Try again tomorrow.",
    )
    member = db.scalar(
        select(Membership.user_id)
        .join(User, User.id == Membership.user_id)
        .where(Membership.org_id == ctx.org.id, User.email == body.email)
    )
    if member is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "That person is already a member")

    now = datetime.now(UTC)
    token, token_hash = new_token()
    expires = now + timedelta(days=settings.invitation_expiry_days)
    inv = db.scalar(
        select(Invitation)
        .where(_open(ctx.org.id), Invitation.email == body.email)
        .with_for_update(of=Invitation)  # the inviter is joined in, and only this row is locked
    )
    if inv is not None:
        # An admin can't rewrite an invitation an owner made for an admin or owner.
        org_service.check_can_manage(ctx.role, Role(inv.role), body.role)
        if not is_pending(inv, now):
            check_member_room(db, settings, ctx.org.id)  # an expired one held no place
        inv.role, inv.token_hash, inv.expires_at = body.role.value, token_hash, expires
        inv.invited_by = ctx.user.id
        action = "invitation.resent"
    else:
        check_member_room(db, settings, ctx.org.id)  # pending invitations hold a place
        inv = Invitation(
            org_id=ctx.org.id,
            email=body.email,
            role=body.role.value,
            token_hash=token_hash,
            invited_by=ctx.user.id,
            created_at=now,
            expires_at=expires,
        )
        db.add(inv)
        action = "invitation.created"
    try:
        db.flush()
    except IntegrityError:  # another admin invited the same address at the same moment
        db.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT, "That address was invited a moment ago. Refresh the list."
        ) from None
    record_audit(
        db,
        org_id=ctx.org.id,
        actor_id=ctx.user.id,
        action=action,
        target_type="invitation",
        target_id=inv.id,
        details={"email": inv.email, "role": inv.role},
    )
    db.commit()
    db.refresh(inv)

    link = invitation_link(settings, token)
    sent, problem = False, None
    if mailer is not None:
        try:
            mailer.send(
                invitation_message(
                    settings,
                    to=inv.email,
                    org_name=ctx.org.name,
                    inviter=ctx.user.display_name or ctx.user.email,
                    role=inv.role,
                    link=link,
                    expires_at=inv.expires_at,
                )
            )
            sent = True
        except EmailError as exc:
            problem = str(exc)
    return InvitationCreated(
        invitation=_out(inv, now), link=link, email_sent=sent, email_error=problem
    )


@router.delete(
    "/orgs/{org_id}/invitations/{invitation_id}", status_code=status.HTTP_204_NO_CONTENT
)
def withdraw(invitation_id: uuid.UUID, ctx: AdminCtx, db: DbSession) -> Response:
    inv = db.scalar(
        select(Invitation).where(_open(ctx.org.id), Invitation.id == invitation_id)
    )
    if inv is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Invitation not found")
    org_service.check_can_manage(ctx.role, Role(inv.role), None)
    inv.revoked_at = datetime.now(UTC)
    record_audit(
        db,
        org_id=ctx.org.id,
        actor_id=ctx.user.id,
        action="invitation.revoked",
        target_type="invitation",
        target_id=inv.id,
        details={"email": inv.email, "role": inv.role},
    )
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


NOT_FOR_YOU = (
    "This invitation link doesn't work for the account you're signed in with. It may have been "
    "withdrawn or replaced by a newer one, or it was sent to a different email address: sign in "
    "with that address, or ask for a new invitation."
)


@router.post("/invitations/accept", response_model=InvitationAccepted)
def accept(
    body: InvitationAccept, user: CurrentUser, db: DbSession, settings: SettingsDep
) -> InvitationAccepted:
    """Join the workspace an invitation is for. Needs the link's secret *and* a signed-in account
    with the invited email address; row-level security also shows a person only the invitations
    sent to their own address."""
    inv = db.scalar(
        select(Invitation)
        .where(Invitation.token_hash == hash_token(body.token), Invitation.email == user.email)
        .with_for_update(of=Invitation)  # the inviter is joined in, and only this row is locked
    )
    if inv is None or inv.revoked_at is not None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, NOT_FOR_YOU)

    set_org(db, inv.org_id)  # the invitation stands in for membership until it is accepted
    org = db.get(Organization, inv.org_id)
    if org is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, NOT_FOR_YOU)
    already = db.get(Membership, (org.id, user.id))
    if inv.accepted_at is not None:
        # Clicking the link again after joining is fine; after leaving, it needs a new invitation.
        if inv.accepted_by == user.id and already is not None:
            return InvitationAccepted(org_id=org.id, org_name=org.name, role=Role(already.role))
        raise HTTPException(status.HTTP_404_NOT_FOUND, NOT_FOR_YOU)

    now = datetime.now(UTC)
    if aware(inv.expires_at) <= now:
        raise HTTPException(
            status.HTTP_410_GONE, "This invitation has expired. Ask for a new one."
        )
    if already is None:
        check_member_room(db, settings, org.id, accepting=inv.id)
        db.add(Membership(org_id=org.id, user_id=user.id, role=inv.role))
    inv.accepted_at, inv.accepted_by = now, user.id
    record_audit(
        db,
        org_id=org.id,
        actor_id=user.id,
        action="invitation.accepted",
        target_type="user",
        target_id=user.id,
        details={"email": user.email, "role": inv.role},
    )
    try:
        db.commit()
    except IntegrityError:  # the same person accepting twice at the same moment
        db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "Already accepted. Refresh.") from None
    role = Role(already.role) if already is not None else Role(inv.role)
    return InvitationAccepted(org_id=org.id, org_name=org.name, role=role)
