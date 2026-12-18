"""Get the database ready for a new release: `python -m app.db.prepare`.

Render runs this before each deploy (`preDeployCommand` in render.yaml), or `python -m app.serve`
runs it each time the API starts (render.free.yaml); it is safe to run any number of times.
It does two things, in this order:

1. Creates the unprivileged role that DATABASE_ROLE names, if it is missing, and grants it the
   tables. The API switches to that role on every connection so PostgreSQL's row-level security
   applies (docs/SECURITY.md). Docker Compose does the same with `infra/db/init/01-app-role.sql`;
   the SQL below is that file with the role name filled in, and a test keeps them identical.
2. Applies migrations (`alembic upgrade head`).

It prints what it did and never the connection string.
"""

from __future__ import annotations

import sys
from pathlib import Path

from alembic.config import Config
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.exc import DBAPIError

from alembic import command
from app.core.config import Settings, get_settings
from app.db.session import _ROLE_NAME

API_DIR = Path(__file__).resolve().parents[2]

# infra/db/init/01-app-role.sql, with `devpilot_app` replaced by {role}. Role names are checked
# against _ROLE_NAME (letters, digits, underscore) before they are put in.
ROLE_SQL = """
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '{role}') THEN
    CREATE ROLE {role} NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;

  EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE ' || quote_ident(current_user)
    || ' IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO {role}';
  EXECUTE 'ALTER DEFAULT PRIVILEGES FOR ROLE ' || quote_ident(current_user)
    || ' IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO {role}';
  EXECUTE 'GRANT {role} TO ' || quote_ident(current_user);
END
$$;

GRANT USAGE ON SCHEMA public TO {role};
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO {role};
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO {role};
"""

NO_PRIVILEGE = (
    "The database user may not create roles, so the role DATABASE_ROLE names ('{role}') can't be "
    "made here. Create it once as a user that may (docs/DEPLOY_RENDER.md, 'If the pre-deploy step "
    "fails'), then deploy again."
)


class PrepareError(Exception):
    """A problem a person has to fix; the message says what, without any secret."""


def role_statements(role: str) -> list[str]:
    if not _ROLE_NAME.match(role):
        raise PrepareError("DATABASE_ROLE must be a plain role name (letters, digits, underscore)")
    sql = ROLE_SQL.replace("{role}", role)
    # The DO block is one statement; the GRANTs after it are one each.
    block, rest = sql.split("$$;", 1)
    return [block + "$$;", *(s.strip() + ";" for s in rest.split(";") if s.strip())]


def ensure_role(engine: Engine, role: str) -> None:
    """Create `role` if missing and grant it the tables; then check it really is unprivileged and
    that the login user can switch to it, which is what the API does on every connection."""
    try:
        with engine.begin() as conn:
            for statement in role_statements(role):
                conn.exec_driver_sql(statement)
    except DBAPIError as exc:
        if getattr(exc.orig, "sqlstate", None) == "42501":  # insufficient_privilege
            raise PrepareError(NO_PRIVILEGE.format(role=role)) from None
        raise
    with engine.begin() as conn:
        row = conn.execute(
            text("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = :role"),
            {"role": role},
        ).one()
        if row.rolsuper or row.rolbypassrls:
            raise PrepareError(
                f"The role '{role}' is a superuser or may bypass row-level security, so tenant "
                "isolation would not apply. Use a role without those rights."
            )
        conn.exec_driver_sql(f'SET LOCAL ROLE "{role}"')


def migrate(settings: Settings) -> None:
    config = Config(str(API_DIR / "alembic.ini"))
    config.set_main_option("script_location", str(API_DIR / "alembic"))
    command.upgrade(config, "head")


def prepare(settings: Settings) -> list[str]:
    """Run both steps; returns what was done, one line each."""
    done: list[str] = []
    role = (settings.database_role or "").strip()
    if role and settings.database_url.startswith("postgresql"):
        engine = create_engine(settings.database_url, hide_parameters=True)
        try:
            ensure_role(engine, role)
        finally:
            engine.dispose()
        done.append(f"role '{role}' is ready")
    else:
        done.append("no DATABASE_ROLE on PostgreSQL: role step skipped")
    migrate(settings)
    done.append("migrations applied")
    return done


def main() -> int:
    try:
        for line in prepare(get_settings()):
            print(f"prepare: {line}")
    except PrepareError as exc:
        print(f"prepare: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
