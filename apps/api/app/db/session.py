import re
from collections.abc import Iterator
from typing import Any

from sqlalchemy import Engine, MetaData, create_engine, event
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
    return create_engine(
        settings.database_url,
        pool_pre_ping=True,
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


def get_db() -> Iterator[Session]:
    get_engine()
    assert _session_factory is not None
    with _session_factory() as session:
        yield session


# Registers the hook that gives every transaction its organization/user/system identity.
from app.db import tenancy as _tenancy  # noqa: E402,F401
