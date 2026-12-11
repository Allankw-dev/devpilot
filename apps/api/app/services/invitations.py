"""Invitations to a workspace (docs/INVITATIONS.md).

The link carries a random secret after `#`, so it never reaches a server log; the database keeps
only its SHA-256. Accepting needs both the secret and a signed-in account with the invited email.
"""

import hashlib
import secrets
import uuid
from datetime import UTC, datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.db.models import Invitation
from app.services.email import Message, one_line

TOKEN_BYTES = 32  # 43 URL-safe characters


def new_token() -> tuple[str, str]:
    """A fresh link secret and the hash to store."""
    token = secrets.token_urlsafe(TOKEN_BYTES)
    return token, hash_token(token)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def aware(moment: datetime) -> datetime:
    """SQLite hands back naive datetimes; every stored time is UTC."""
    return moment if moment.tzinfo is not None else moment.replace(tzinfo=UTC)


def is_pending(invitation: Invitation, now: datetime) -> bool:
    return (
        invitation.accepted_at is None
        and invitation.revoked_at is None
        and aware(invitation.expires_at) > now
    )


def pending_count(
    db: Session, org_id: uuid.UUID, *, exclude: uuid.UUID | None = None
) -> int:
    """Invitations that could still be accepted: they hold a place under the plan's member limit."""
    query = select(func.count()).where(
        Invitation.org_id == org_id,
        Invitation.accepted_at.is_(None),
        Invitation.revoked_at.is_(None),
        Invitation.expires_at > datetime.now(UTC),
    )
    if exclude is not None:
        query = query.where(Invitation.id != exclude)
    return db.scalar(query) or 0


def invitation_link(settings: Settings, token: str) -> str:
    return f"{settings.web_base_url}/invite#{token}"


def invitation_message(
    settings: Settings,
    *,
    to: str,
    org_name: str,
    inviter: str,
    role: str,
    link: str,
    expires_at: datetime,
) -> Message:
    product = settings.product_name
    org = one_line(org_name, 80)
    who = one_line(inviter, 120)
    body = (
        f"{who} invited you to join the workspace \"{org}\" on {product} as {role}.\n"
        "\n"
        "Accept the invitation:\n"
        f"{link}\n"
        "\n"
        f"Sign in or create an account with this email address ({to}) to accept it. "
        f"The link works until {aware(expires_at):%d %B %Y, %H:%M} UTC.\n"
        "\n"
        "If you weren't expecting this, you can ignore this email.\n"
    )
    return Message(to=to, subject=f"{who} invited you to {org} on {product}", body=body)
