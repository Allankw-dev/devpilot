"""Usage limits that concurrent requests can't slip past.

The old approach counted finished AI calls and then compared. Twenty requests arriving together all
saw "0 used" and all went ahead. Here a slot is taken with ONE atomic statement (insert the counter,
or add 1 only if it is still below the limit), so the database decides who gets the last slot.

- The slot is taken in its own short transaction, committed at once. That way the row lock is not
  held while a slow AI call runs, and a request that fails later has still used its slot (the safe
  direction: a blocked request costs nothing, an attempted one counts).
- Windows are fixed (this minute, this UTC day), not sliding: right at a boundary someone can use
  up to twice the limit across two windows. That is the price of needing no extra service.
- Window edges come from this server's clock. Several API servers need clocks within a few seconds
  of each other, which any normal host already has.
"""

import uuid
from datetime import UTC, datetime

from fastapi import HTTPException, status
from sqlalchemy import case, delete, select, update
from sqlalchemy.dialects import postgresql, sqlite
from sqlalchemy.engine import Connection, Engine
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.db.models import RateCounter

MINUTE = 60
DAY = 86_400


def _bucket(now: datetime, window_seconds: int) -> int:
    return int(now.timestamp()) // window_seconds


def try_consume(
    bind: Engine | Connection,
    key: str,
    limit: int,
    window_seconds: int,
    *,
    amount: int = 1,
    now: datetime | None = None,
) -> bool:
    """Take `amount` slots of `key` in the current window (all or none). True if there was room,
    False if that would pass the limit. Safe to call from many requests and many servers at once."""
    if limit < 1 or amount < 1 or amount > limit:
        return False
    bucket = _bucket(now or datetime.now(UTC), window_seconds)
    dialect = bind.dialect.name
    if dialect == "postgresql":
        pg_stmt = postgresql.insert(RateCounter).values(key=key, window=bucket, count=amount)
        stmt = pg_stmt.on_conflict_do_update(
            index_elements=[RateCounter.key, RateCounter.window],
            set_={"count": RateCounter.count + amount},
            where=RateCounter.count + amount <= limit,
        ).returning(RateCounter.count)
    elif dialect == "sqlite":  # used by the test suite
        lite_stmt = sqlite.insert(RateCounter).values(key=key, window=bucket, count=amount)
        stmt = lite_stmt.on_conflict_do_update(
            index_elements=[RateCounter.key, RateCounter.window],
            set_={"count": RateCounter.count + amount},
            where=RateCounter.count + amount <= limit,
        ).returning(RateCounter.count)
    else:
        raise NotImplementedError(f"Usage limits need PostgreSQL or SQLite, not {dialect}")

    with Session(bind=bind) as session:
        count = session.scalar(stmt)
        # The first slot of a window forgets the key's finished ones, so the table doesn't grow.
        if count == amount:
            session.execute(
                delete(RateCounter).where(RateCounter.key == key, RateCounter.window < bucket)
            )
        session.commit()
    return count is not None


def adjust(
    bind: Engine | Connection, key: str, delta: int, window_seconds: int, *, now: datetime
) -> None:
    """Add `delta` (may be negative) to `key`'s count in the window that contains `now`, never
    going below 0. For correcting a reservation once the real amount is known. Does nothing if
    that window's row is gone (the window ended and a newer one replaced it)."""
    bucket = _bucket(now, window_seconds)
    new_count = RateCounter.count + delta
    with Session(bind=bind) as session:
        session.execute(
            update(RateCounter)
            .where(RateCounter.key == key, RateCounter.window == bucket)
            .values(count=case((new_count < 0, 0), else_=new_count))
        )
        session.commit()


def retry_after(window_seconds: int, now: datetime | None = None) -> int:
    """Whole seconds until the current window ends (at least 1): when a refused caller may retry."""
    elapsed = int((now or datetime.now(UTC)).timestamp()) % window_seconds
    return max(1, window_seconds - elapsed)


def enforce(db: Session, key: str, limit: int, window_seconds: int, message: str) -> None:
    """Take a slot or raise 429 with `message` and a Retry-After header."""
    if not try_consume(db.get_bind(), key, limit, window_seconds):
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            message,
            headers={"Retry-After": str(retry_after(window_seconds))},
        )


def enforce_api_rate(db: Session, settings: Settings, user_id: uuid.UUID, method: str) -> None:
    """Every signed-in request takes a slot: reads and changes have separate budgets per person
    per minute. A limit of 0 turns that budget off."""
    write = method.upper() not in {"GET", "HEAD", "OPTIONS"}
    limit = (
        settings.api_write_rate_limit_per_minute
        if write
        else settings.api_read_rate_limit_per_minute
    )
    if limit <= 0:
        return
    enforce(
        db,
        f"user:{user_id}:api-{'write' if write else 'read'}",
        limit,
        MINUTE,
        "Too many requests. Wait a minute and try again.",
    )


def enforce_user_rate(
    db: Session, user_id: uuid.UUID, feature: str, per_minute: int, *, what: str
) -> None:
    """A person may start `per_minute` requests of `feature` each minute."""
    enforce(
        db,
        f"user:{user_id}:{feature}",
        per_minute,
        MINUTE,
        f"You're requesting a lot of {what}. Wait a minute and try again.",
    )


def current_count(db: Session, key: str, window_seconds: int) -> int:
    """How many of `key` were taken in the current window (0 if none)."""
    bucket = _bucket(datetime.now(UTC), window_seconds)
    count = db.scalar(
        select(RateCounter.count).where(RateCounter.key == key, RateCounter.window == bucket)
    )
    return count or 0


def org_daily_request_limit(db: Session, settings: Settings, org_id: uuid.UUID) -> int:
    """The workspace's plan's daily AI requests when billing is on, else
    AI_ORG_DAILY_REQUEST_LIMIT (0 = no cap)."""
    from app.services.billing.plans import org_limits  # imports models; keep this module light

    limits = org_limits(db, settings, org_id)
    return limits.daily_requests if limits is not None else settings.ai_org_daily_request_limit


def enforce_org_daily(db: Session, settings: Settings, org_id: uuid.UUID) -> None:
    """One organization's cap on AI requests (Ask, reviews, CI analyses, issue plans) per UTC
    day: its plan's when billing is on, else AI_ORG_DAILY_REQUEST_LIMIT.
    Does nothing when billing is off and that setting is 0."""
    limit = org_daily_request_limit(db, settings, org_id)
    if limit <= 0 and settings.billing_provider == "paddle":
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "Your workspace's plan includes no AI requests. Upgrade the plan in Settings.",
        )
    if limit <= 0:
        return
    enforce(
        db,
        f"org:{org_id}:ai-requests",
        limit,
        DAY,
        "Your organization has used its AI requests for today. They reset at midnight UTC.",
    )
