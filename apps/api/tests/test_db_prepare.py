"""`python -m app.db.prepare`: the pre-deploy step that makes the unprivileged role and migrates."""

import re
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import Engine, create_engine, event, text

from app.core.config import Settings
from app.db import prepare as prep
from tests.conftest import ON_POSTGRES

REPO = Path(__file__).resolve().parents[3]
URL = "postgresql+psycopg://devpilot:a-long-db-password@db.internal:5432/devpilot"


def _normalize(sql: str) -> str:
    without_comments = re.sub(r"--[^\n]*", "", sql)
    return " ".join(without_comments.split())


def test_the_role_sql_is_the_docker_init_file() -> None:
    """Docker Compose and Render must give the database the same role and grants."""
    init = (REPO / "infra/db/init/01-app-role.sql").read_text(encoding="utf-8")
    assert _normalize(" ".join(prep.role_statements("devpilot_app"))) == _normalize(init)


def test_the_role_sql_splits_into_the_block_and_three_grants() -> None:
    statements = prep.role_statements("devpilot_app")
    assert len(statements) == 4
    assert statements[0].lstrip().startswith("DO $$") and statements[0].rstrip().endswith("$$;")
    assert all(s.startswith("GRANT ") for s in statements[1:])


@pytest.mark.parametrize("role", ["", "app; DROP TABLE users", 'x"y', "a b", "1abc"])
def test_only_plain_role_names_are_accepted(role: str) -> None:
    with pytest.raises(prep.PrepareError):
        prep.role_statements(role)


def test_without_a_role_or_postgresql_only_migrations_run(monkeypatch: pytest.MonkeyPatch) -> None:
    ran: list[Settings] = []
    monkeypatch.setattr(prep, "migrate", ran.append)
    monkeypatch.setattr(prep, "ensure_role", lambda *_: pytest.fail("no role step expected"))
    done = prep.prepare(Settings(_env_file=None, database_url="sqlite:///x.db", database_role="r"))
    assert done == ["no DATABASE_ROLE on PostgreSQL: role step skipped", "migrations applied"]
    assert len(ran) == 1


def test_the_role_step_runs_before_migrations(monkeypatch: pytest.MonkeyPatch) -> None:
    order: list[str] = []
    monkeypatch.setattr(prep, "ensure_role", lambda _engine, role: order.append(f"role {role}"))
    monkeypatch.setattr(prep, "migrate", lambda _s: order.append("migrate"))
    prep.prepare(Settings(_env_file=None, database_url=URL, database_role="devpilot_app"))
    assert order == ["role devpilot_app", "migrate"]


def test_a_problem_is_reported_without_the_connection_string(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    def refuse(_engine: Any, role: str) -> None:
        raise prep.PrepareError(prep.NO_PRIVILEGE.format(role=role))

    monkeypatch.setenv("DATABASE_URL", URL)
    monkeypatch.setenv("DATABASE_ROLE", "devpilot_app")
    monkeypatch.setattr(prep, "get_settings", lambda: Settings(_env_file=None))
    monkeypatch.setattr(prep, "ensure_role", refuse)
    monkeypatch.setattr(prep, "migrate", lambda _s: pytest.fail("must not migrate after a failure"))
    assert prep.main() == 1
    out = capsys.readouterr()
    assert "may not create roles" in out.err
    assert "a-long-db-password" not in out.err + out.out and "db.internal" not in out.err + out.out


# ---------- on a real PostgreSQL ----------

pg_only = pytest.mark.skipif(not ON_POSTGRES, reason="needs PostgreSQL")
ROLES = ("devpilot_prep_app", "devpilot_prep_bypass", "devpilot_prep_limited", "devpilot_prep_new")


@pytest.fixture
def pg(admin_engine: Engine | None) -> Iterator[Engine]:
    assert admin_engine is not None

    def drop_roles() -> None:
        with admin_engine.begin() as conn:
            for role in ROLES:
                if conn.execute(text("SELECT 1 FROM pg_roles WHERE rolname = :r"), {"r": role}).scalar():
                    conn.exec_driver_sql(f"DROP OWNED BY {role}")
                    conn.exec_driver_sql(f"DROP ROLE {role}")
            conn.exec_driver_sql("DROP TABLE IF EXISTS prep_probe")

    drop_roles()
    with admin_engine.begin() as conn:
        conn.exec_driver_sql("CREATE TABLE prep_probe (id int)")
        conn.exec_driver_sql("INSERT INTO prep_probe VALUES (1)")
    yield admin_engine
    drop_roles()


@pg_only
def test_the_role_is_created_once_unprivileged_and_can_use_the_tables(pg: Engine) -> None:
    prep.ensure_role(pg, "devpilot_prep_app")
    prep.ensure_role(pg, "devpilot_prep_app")  # every deploy runs it again
    with pg.begin() as conn:
        row = conn.execute(
            text(
                "SELECT rolcanlogin, rolsuper, rolbypassrls FROM pg_roles "
                "WHERE rolname = 'devpilot_prep_app'"
            )
        ).one()
        assert tuple(row) == (False, False, False)
        conn.exec_driver_sql("SET LOCAL ROLE devpilot_prep_app")
        assert conn.exec_driver_sql("SELECT count(*) FROM prep_probe").scalar() == 1
        # a table made later by the migrating user is usable too (default privileges)
        conn.exec_driver_sql("RESET ROLE")
        conn.exec_driver_sql("CREATE TABLE prep_later (id int)")
        conn.exec_driver_sql("SET LOCAL ROLE devpilot_prep_app")
        conn.exec_driver_sql("INSERT INTO prep_later VALUES (1)")
        conn.exec_driver_sql("RESET ROLE")
        conn.exec_driver_sql("DROP TABLE prep_later")


@pg_only
def test_a_role_that_skips_row_level_security_is_refused(pg: Engine) -> None:
    with pg.begin() as conn:
        conn.exec_driver_sql("CREATE ROLE devpilot_prep_bypass NOLOGIN BYPASSRLS")
    with pytest.raises(prep.PrepareError, match="bypass row-level security"):
        prep.ensure_role(pg, "devpilot_prep_bypass")


@pg_only
def test_a_user_who_may_not_create_roles_gets_a_clear_message(pg: Engine) -> None:
    with pg.begin() as conn:
        conn.exec_driver_sql("CREATE ROLE devpilot_prep_limited NOLOGIN")
    limited = create_engine(pg.url, hide_parameters=True)

    @event.listens_for(limited, "connect")
    def _as_limited(dbapi_conn: Any, _: Any) -> None:
        dbapi_conn.execute("SET ROLE devpilot_prep_limited")
        dbapi_conn.commit()

    try:
        with pytest.raises(prep.PrepareError, match="may not create roles"):
            prep.ensure_role(limited, "devpilot_prep_new")
    finally:
        limited.dispose()
