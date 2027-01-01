"""Deleting one's own account: what it would mean, and doing it."""

import logging
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials

from app.api.deps import CurrentUser, DbSession, bearer_scheme
from app.core.config import Settings, get_settings
from app.schemas import AccountDeletionIn, AccountDeletionOut, BlockedWorkspaceOut, WorkspaceRef
from app.services.accounts import (
    SignInNotDeleted,
    SignInNotSetUp,
    SignIns,
    forget,
    outlook,
)

logger = logging.getLogger(__name__)
router = APIRouter(tags=["me"])

NOT_SET_UP = "This server can't delete accounts yet. Nothing was deleted."
UNDONE = "The account deletion was undone: nothing in the audit lines of this request happened"


def get_sign_ins(settings: Annotated[Settings, Depends(get_settings)]) -> SignIns:
    return SignIns(settings)


SignInsDep = Annotated[SignIns, Depends(get_sign_ins)]


@router.get("/me/deletion", response_model=AccountDeletionOut)
def what_deletion_means(
    user: CurrentUser, db: DbSession, sign_ins: SignInsDep
) -> AccountDeletionOut:
    """What happens to each of your workspaces if you delete your account. Changes nothing."""
    found = outlook(db, user.id)
    return AccountDeletionOut(
        available=sign_ins.available,
        deletes=[WorkspaceRef(id=o.id, name=o.name) for o in found.deletes],
        leaves=[WorkspaceRef(id=o.id, name=o.name) for o in found.leaves],
        blocked=[BlockedWorkspaceOut(id=o.id, name=o.name, reason=r) for o, r in found.blocked],
    )


@router.post("/me/deletion", status_code=status.HTTP_204_NO_CONTENT)
def delete_account(
    body: AccountDeletionIn,
    user: CurrentUser,
    db: DbSession,
    sign_ins: SignInsDep,
    creds: Annotated[HTTPAuthorizationCredentials, Depends(bearer_scheme)],
) -> None:
    """Delete your account, its sign-in, and the workspaces nobody else is in. Can't be undone."""
    if body.email.strip().lower() != user.email.lower():
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "That is not your email address")
    if not sign_ins.available:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, NOT_SET_UP)
    found = outlook(db, user.id, lock=True)
    if found.blocked:
        names = ", ".join(o.name for o, _ in found.blocked)
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"First hand over or delete these workspaces: {names}. Nothing was deleted.",
        )
    forget(db, user, found)
    # Last, and before the commit: if Supabase refuses, everything above is undone.
    try:
        sign_ins.delete_own(creds.credentials)
    except (SignInNotSetUp, SignInNotDeleted) as exc:
        db.rollback()
        logger.warning(UNDONE)
        if isinstance(exc, SignInNotSetUp):
            raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, NOT_SET_UP) from None
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY,
            "The sign-in service didn't answer. Nothing was deleted; try again in a minute.",
        ) from None
    db.commit()
