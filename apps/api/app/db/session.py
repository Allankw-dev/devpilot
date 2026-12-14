import asyncio
import re
from collections.abc import AsyncIterator
from typing import Any
from weakref import WeakKeyDictionary

from fastapi.concurrency import contextmanager_in_threadpool
from sqlalchemy import Engine, MetaData, create_engine, event, make_url
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.core.config import Settings, get_settings

NAMING_CONVENTION = {
    "ix": "ix_%(column_0_label)s",
    "uq": "uq_%(table_name)s_%(column_0_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING_CONVENTION)


# Connections of one process. Only REQUESTS_AT_ONCE requests work at a time; the others wait their
# turn without holding anything. The rest are spare, for what a request does on a second connection
# while it holds its own (rate counters, AI usage records): short and never needing a third, so they
# always finish. Without spares, a crowd of requests waits for each other and the API freezes.
# PostgreSQL allows 100 connections in all by default (docs/OPERATIONS.md).
POOL_SIZE = 10
POOL_OVERFLOW = 10  # opened when needed, closed afterwards
REQUESTS_AT_ONCE = 15

_turns: WeakKeyDictionary[asyncio.AbstractEventLoop, asyncio.Semaphore] = WeakKeyDictionary()

_engine: Engine | None = None
_session_factory: sessionmaker[Session] | None = None
_system_factory: sessionmaker[Session] | None = None

_ROLE_NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,62}$")


def connect_args(settings: Settings) -> dict[str, int | str]:
    """Options for every PostgreSQL connection: give up connecting after a few seconds, and let
    PostgreSQL cancel any single statement that runs longer than the statement timeout."""
    if not settings.database_url.startswith("postgresql"):
        return {}
    args: dict[str, int | str] = {"connect_timeout": settings.db_connect_timeout_seconds}
    if settings.db_statement_timeout_seconds > 0:
        args["options"] = f"-c statement_timeout={settings.db_statement_timeout_seconds * 1000}"
    return args


def make_engine(settings: Settings) -> Engine:
    """The app's engine. `hide_parameters` keeps bound values (tokens, prompts, chunk text) out
    of database error messages, which end up in logs and in exception reports."""
    # SQLite in memory (some tests) has one connection and no pool to size.
    in_memory = make_url(settings.database_url).database in (None, "", ":memory:")
    pool = {} if in_memory else {"pool_size": POOL_SIZE, "max_overflow": POOL_OVERFLOW}
    return create_engine(
        settings.database_url,
        pool_pre_ping=True,
        **pool,
        hide_parameters=True,
        connect_args=connect_args(settings),
    )


def get_engine() -> Engine:
    global _engine, _session_factory, _system_factory
    if _engine is None:
        settings = get_settings()
        _engine = make_engine(settings)
        if settings.database_role and settings.database_url.startswith("postgresql"):
            _run_as_role(_engine, settings.database_role)
        # Web requests start with no organization, user or system flag: they must establish who
        # they act for (see app.db.tenancy). Background work acts across organizations.
        _session_factory = sessionmaker(bind=_engine, expire_on_commit=False)
        _system_factory = sessionmaker(
            bind=_engine, expire_on_commit=False, info={"system": True}
        )
    return _engine


def _run_as_role(engine: Engine, role: str) -> None:
    """Make every new connection act as `role`, so row-level security applies even when the login
    user is a superuser (the default of the stock Docker image) and would otherwise skip it."""
    if not _ROLE_NAME.match(role):
        raise ValueError("DATABASE_ROLE must be a plain role name (letters, digits, underscore)")

    @event.listens_for(engine, "connect")
    def _set_role(dbapi_connection: Any, _record: Any) -> None:
        try:
            dbapi_connection.execute(f'SET ROLE "{role}"')
            dbapi_connection.commit()
        except Exception as exc:
            dbapi_connection.rollback()
            raise RuntimeError(
                f"DATABASE_ROLE is set to '{role}', but the database would not switch to it "
                "(the role does not exist, or the login user may not use it). Create it as in "
                "docs/SELF_HOSTING.md step 6, or remove DATABASE_ROLE from .env and restart."
            ) from exc


def get_session_factory() -> sessionmaker[Session]:
    """For background work (jobs, webhooks) that needs its own session outside a request. These
    sessions act across organizations ("system" mode), so use them only where there is no
    signed-in user; a request must use `get_db`."""
    get_engine()
    assert _system_factory is not None
    return _system_factory


async def get_db() -> AsyncIterator[Session]:
    """A request's session. Waiting for a turn is async on purpose: it takes up no thread, and the
    requests that have a connection need threads to finish and give it back."""
    get_engine()
    assert _session_factory is not None
    turns = _turns.setdefault(asyncio.get_running_loop(), asyncio.Semaphore(REQUESTS_AT_ONCE))
    async with turns, contextmanager_in_threadpool(_session_factory()) as session:
        yield session


# Registers the hook that gives every transaction its organization/user/system identity.
from app.db import tenancy as _tenancy  # noqa: E402,F401
