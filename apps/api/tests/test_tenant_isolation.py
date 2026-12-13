"""Tenant isolation enforced by the database (PostgreSQL row-level security).

The application already scopes every query to the caller's organization. These tests prove the
second lock: even if a route forgets to, the database itself refuses to show or change another
organization's rows. They run as an unprivileged role (a superuser skips row-level security), so
they need PostgreSQL (`TEST_DATABASE_URL`) and a database user allowed to create that role.
"""

import re
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any, cast
from unittest.mock import MagicMock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine, func, select, text
from sqlalchemy.engine import CursorResult
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session, sessionmaker

from app.api.deps import AnyMember, DbSession
from app.api.v1.health import get_redis
from app.db.models import (
    AiKey,
    AuditLog,
    CodeChunk,
    Conversation,
    ConversationMessage,
    GithubInstallation,
    LlmUsage,
    Membership,
    Organization,
    PullRequest,
    PullRequestReview,
    Repository,
    ReviewFinding,
    Team,
    User,
)
from app.db.session import Base, _run_as_role, get_db
from app.db.tenancy import (
    EXEMPT_TABLES,
    PROTECTED_TABLES,
    rls_statements,
    rls_status,
    set_org,
    set_user,
)
from app.main import app
from tests.conftest import ON_POSTGRES, Person

needs_rls = pytest.mark.skipif(
    not ON_POSTGRES, reason="row-level security needs PostgreSQL (set TEST_DATABASE_URL)"
)


# ---------- the guard against forgetting a table (runs on every database) ----------


def test_every_table_is_protected_or_deliberately_exempt() -> None:
    """Adding a table means deciding who may see its rows. This fails until that is decided."""
    every = set(Base.metadata.tables)
    assert every == set(PROTECTED_TABLES) | set(EXEMPT_TABLES), (
        "Tables with no isolation decision: "
        f"{sorted(every - set(PROTECTED_TABLES) - set(EXEMPT_TABLES))}; "
        f"listed but no longer exist: {sorted((set(PROTECTED_TABLES) | set(EXEMPT_TABLES)) - every)}"
    )
    assert not set(PROTECTED_TABLES) & set(EXEMPT_TABLES)
    assert all(reason.strip() for reason in EXEMPT_TABLES.values())


def test_every_protected_table_gets_enabled_forced_and_a_policy() -> None:
    statements = "\n".join(rls_statements())
    for table in PROTECTED_TABLES:
        assert f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY" in statements
        assert f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY" in statements
        assert f"CREATE POLICY tenant_isolation ON {table}" in statements
    # A setting that was never set reads as NULL, so a forgotten context shows nothing.
    assert "current_setting('app.org_id', true)" in statements


def test_setting_the_context_is_harmless_where_there_is_no_row_level_security(db: Session) -> None:
    set_org(db, uuid.uuid4())
    set_user(db, uuid.uuid4())
    assert db.info["org_id"] and db.info["user_id"]


@pytest.mark.parametrize(
    "bad", ["", "a b", 'x"; DROP TABLE users; --', "role-with-dash", "1starts_with_digit", "a" * 64]
)
def test_the_database_role_setting_only_accepts_a_plain_role_name(bad: str) -> None:
    with pytest.raises(ValueError, match="plain role name"):
        _run_as_role(create_engine("sqlite://"), bad)


def test_a_plain_role_name_is_accepted() -> None:
    _run_as_role(create_engine("sqlite://"), "devpilot_app")


def test_health_says_whether_isolation_is_enforced(engine: Engine, rls_enforced: bool) -> None:
    with sessionmaker(bind=engine)() as db:
        app.dependency_overrides[get_db] = lambda: db
        app.dependency_overrides[get_redis] = lambda: MagicMock()
        try:
            body = TestClient(app).get("/api/v1/health").json()
        finally:
            app.dependency_overrides.clear()
    if engine.dialect.name != "postgresql":
        expected = "not_applicable"
    else:
        expected = "enforced" if rls_enforced else "not_enforced"
    assert body["row_level_security"] == expected


# ---------- the Docker setup that makes the unprivileged role the default ----------

REPO = Path(__file__).resolve().parents[3]
ROLE_SCRIPT = REPO / "infra" / "db" / "init" / "01-app-role.sql"


def test_docker_creates_the_role_the_env_example_asks_for() -> None:
    """If these three drift apart, a fresh install breaks, so one test ties them together."""
    script = ROLE_SCRIPT.read_text()
    compose = (REPO / "docker-compose.yml").read_text()
    env_example = (REPO / ".env.example").read_text()
    role = re.search(r"^DATABASE_ROLE=(\w+)\s*$", env_example, re.M)
    assert role, ".env.example should set DATABASE_ROLE (not leave it commented out)"
    assert f"CREATE ROLE {role.group(1)} " in script
    assert "NOSUPERUSER" in script and "NOBYPASSRLS" in script
    assert "./infra/db/init:/docker-entrypoint-initdb.d" in compose


@needs_rls
def test_the_role_script_can_run_twice_and_gives_the_app_role_what_it_needs(
    admin_engine: Engine, rls_enforced: bool
) -> None:
    if not rls_enforced:
        pytest.skip("the database user cannot create roles")
    sql = ROLE_SCRIPT.read_text()
    with admin_engine.begin() as conn:
        # Default privileges outlive the tables in a database, so start from none: otherwise a
        # leftover from an earlier run would make this pass even if the script stopped granting them.
        conn.exec_driver_sql(
            "DO $$ BEGIN IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'devpilot_app') THEN "
            "ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM devpilot_app; "
            "ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM devpilot_app; "
            "END IF; END $$"
        )
        conn.exec_driver_sql(sql)
        conn.exec_driver_sql(sql)  # Docker runs it once, but people will run it by hand too
        privileged = conn.execute(
            text("SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = 'devpilot_app'")
        ).scalar()
        assert privileged is False

        def can(table: str, action: str) -> bool:
            return bool(
                conn.execute(
                    text("SELECT has_table_privilege('devpilot_app', :t, :a)"),
                    {"t": table, "a": action},
                ).scalar()
            )

        assert can("conversations", "INSERT") and can("conversations", "DELETE")
        conn.exec_driver_sql("CREATE TABLE zz_created_later (id int)")  # as a later migration would
        assert can("zz_created_later", "SELECT") and can("zz_created_later", "INSERT")
        conn.exec_driver_sql("DROP TABLE zz_created_later")


@needs_rls
def test_a_missing_database_role_fails_with_a_message_that_says_what_to_do(
    admin_engine: Engine,
) -> None:
    broken = create_engine(admin_engine.url)
    _run_as_role(broken, "devpilot_no_such_role")
    with pytest.raises(RuntimeError, match=r"DATABASE_ROLE.*devpilot_no_such_role.*SELF_HOSTING"):
        broken.connect()
    broken.dispose()


# ---------- two organizations' worth of data ----------


@dataclass
class Tenant:
    org_id: uuid.UUID
    user_id: uuid.UUID
    conversation_id: uuid.UUID


def make_tenant(factory: sessionmaker[Session], n: int) -> Tenant:
    """One organization with a row in every kind of table, written the way a worker writes."""
    with factory() as db:
        user = User(id=uuid.uuid4(), email=f"user{n}@example.com")
        db.add(user)
        db.flush()
        org = Organization(name=f"Org {n}", slug=f"org-{n}", created_by=user.id)
        db.add(org)
        db.flush()
        db.add(Membership(org_id=org.id, user_id=user.id, role="owner"))
        db.add(Team(org_id=org.id, name="Core"))
        inst = GithubInstallation(
            org_id=org.id, installation_id=1000 + n, account_id=n, account_login=f"acme{n}",
            account_type="Organization",
        )
        db.add(inst)
        db.flush()
        repo = Repository(
            installation_id=inst.id, github_id=n, full_name=f"acme{n}/web", name="web",
            owner_login=f"acme{n}", html_url="https://github.com/x/y",
        )
        db.add(repo)
        db.flush()
        pr = PullRequest(repo_id=repo.id, number=1, title="t", state="open", html_url="https://x")
        db.add(pr)
        db.flush()
        review = PullRequestReview(pr_id=pr.id, status="ready")
        db.add(review)
        db.flush()
        db.add(
            ReviewFinding(
                review_id=review.id, file_path="a.py", category="security", severity="high",
                confidence="high", title="t", explanation="e", origin="ai",
            )
        )
        db.add(
            CodeChunk(
                repo_id=repo.id, path="a.py", start_line=1, end_line=2, content="secret code",
                embedding=[0.1] * 768,
            )
        )
        conv = Conversation(org_id=org.id, user_id=user.id, title="chat")
        db.add(conv)
        db.flush()
        db.add(ConversationMessage(conversation_id=conv.id, role="user", content="secret question"))
        db.add(LlmUsage(org_id=org.id, provider="gemini", model="m", operation="generate", feature="ask", status="ok"))
        db.add(AuditLog(org_id=org.id, action="test.action"))
        db.add(AiKey(org_id=org.id, provider="gemini", model="m", encrypted_key="x", position=0))
        db.commit()
        return Tenant(org_id=org.id, user_id=user.id, conversation_id=conv.id)


# Every protected table that can be counted through a model, with how a count is taken.
COUNTED: list[Any] = [
    Team, GithubInstallation, Repository, PullRequest, PullRequestReview, ReviewFinding,
    CodeChunk, Conversation, ConversationMessage, LlmUsage, AuditLog, AiKey, Membership,
    Organization,
]


def count(db: Session, model: Any) -> int:
    return int(db.scalar(select(func.count()).select_from(model)) or 0)


@pytest.fixture
def two_tenants(
    engine: Engine, session_factory: sessionmaker[Session], rls_enforced: bool
) -> tuple[Tenant, Tenant]:
    if not rls_enforced:
        pytest.skip("the database user cannot create the unprivileged test role")
    return make_tenant(session_factory, 1), make_tenant(session_factory, 2)


def plain(engine: Engine) -> Session:
    """A session with no organization, user or system flag: what a request starts with."""
    return sessionmaker(bind=engine, expire_on_commit=False)()


# ---------- what the database enforces ----------


@needs_rls
def test_without_a_context_nothing_is_visible(engine: Engine, two_tenants: tuple[Tenant, Tenant]) -> None:
    with plain(engine) as db:
        assert {m.__tablename__: count(db, m) for m in COUNTED if count(db, m)} == {}


@needs_rls
def test_an_organization_sees_only_its_own_rows_in_every_table(
    engine: Engine, two_tenants: tuple[Tenant, Tenant]
) -> None:
    a, b = two_tenants
    with plain(engine) as db:
        set_org(db, a.org_id)
        for model in COUNTED:
            assert count(db, model) == 1, f"{model.__tablename__} should show exactly org A's row"
        assert db.scalar(select(Conversation.id)) == a.conversation_id
        # The big, sensitive one: another organization's source code is not even countable.
        assert db.scalar(select(func.count()).select_from(CodeChunk).where(CodeChunk.content == "secret code")) == 1
    with plain(engine) as db:
        set_org(db, b.org_id)
        assert db.scalar(select(Conversation.id)) == b.conversation_id


@needs_rls
def test_a_row_of_another_organization_cannot_be_written_changed_or_deleted(
    engine: Engine, two_tenants: tuple[Tenant, Tenant]
) -> None:
    a, b = two_tenants
    with plain(engine) as db:
        set_org(db, a.org_id)
        db.add(Conversation(org_id=b.org_id, user_id=a.user_id, title="planted"))
        with pytest.raises(DBAPIError, match="row-level security"):
            db.flush()
        db.rollback()

        changed = cast(
            CursorResult[Any], db.execute(text("UPDATE conversations SET title = 'hacked'"))
        ).rowcount
        deleted = cast(
            CursorResult[Any],
            db.execute(text("DELETE FROM conversations WHERE id = :id"), {"id": b.conversation_id}),
        ).rowcount
        assert (changed, deleted) == (1, 0)  # only A's own row was touched; B's is out of reach
        db.rollback()


@needs_rls
def test_a_user_sees_only_their_own_organizations_and_memberships(
    engine: Engine, two_tenants: tuple[Tenant, Tenant]
) -> None:
    a, _ = two_tenants
    with plain(engine) as db:
        set_user(db, a.user_id)
        assert [o.name for o in db.scalars(select(Organization))] == ["Org 1"]
        assert [m.org_id for m in db.scalars(select(Membership))] == [a.org_id]
        assert count(db, Conversation) == 0  # knowing who you are is not access to an organization's data


@needs_rls
def test_system_mode_sees_everything(engine: Engine, session_factory: sessionmaker[Session], two_tenants: tuple[Tenant, Tenant]) -> None:
    with session_factory() as db:
        assert count(db, Conversation) == 2 and count(db, CodeChunk) == 2


@needs_rls
def test_the_context_does_not_outlive_its_session_on_the_same_database_connection(
    engine: Engine, two_tenants: tuple[Tenant, Tenant]
) -> None:
    a, _ = two_tenants
    first = plain(engine)
    set_org(first, a.org_id)
    pid = first.scalar(text("SELECT pg_backend_pid()"))
    assert count(first, Conversation) == 1
    first.close()  # the connection goes back to the pool, still alive

    second = plain(engine)
    try:
        assert second.scalar(text("SELECT pg_backend_pid()")) == pid  # the very same connection
        assert count(second, Conversation) == 0  # ... and it knows nothing about org A
    finally:
        second.close()


@needs_rls
def test_the_context_is_reapplied_after_every_commit(engine: Engine, two_tenants: tuple[Tenant, Tenant]) -> None:
    a, _ = two_tenants
    with plain(engine) as db:
        set_org(db, a.org_id)
        db.add(AuditLog(org_id=a.org_id, action="first"))
        db.commit()  # a new transaction starts now
        assert count(db, AuditLog) == 2  # still A's rows only
        db.add(AuditLog(org_id=a.org_id, action="second"))
        db.commit()
        assert count(db, AuditLog) == 3


@needs_rls
def test_a_route_that_forgets_to_filter_by_organization_still_cannot_leak(
    client: TestClient, session_factory: sessionmaker[Session], person: Any, rls_enforced: bool
) -> None:
    """The point of the feature: a bug in a route, not in the database, cannot expose another org."""
    if not rls_enforced:
        pytest.skip("the database user cannot create the unprivileged test role")
    ana: Person = person("ana@example.com")
    ben: Person = person("ben@example.com")
    org_a = client.post("/api/v1/orgs", json={"name": "Ana Inc"}, headers=ana.headers).json()["id"]
    org_b = client.post("/api/v1/orgs", json={"name": "Ben Inc"}, headers=ben.headers).json()["id"]
    with session_factory() as db:
        a_chat = Conversation(org_id=uuid.UUID(org_a), user_id=ana.id, title="ana's chat")
        b_chat = Conversation(org_id=uuid.UUID(org_b), user_id=ben.id, title="ben's chat")
        db.add_all([a_chat, b_chat])
        db.commit()
        a_id, b_id = str(a_chat.id), str(b_chat.id)

    leaky = FastAPI()

    @leaky.get("/orgs/{org_id}/everything")
    def everything(ctx: AnyMember, db: DbSession) -> list[str]:
        # The bug: no `.where(Conversation.org_id == ctx.org.id)`.
        return [str(c.id) for c in db.scalars(select(Conversation))]

    leaky.dependency_overrides = dict(app.dependency_overrides)
    http = TestClient(leaky)
    assert http.get(f"/orgs/{org_a}/everything", headers=ana.headers).json() == [a_id]
    assert http.get(f"/orgs/{org_b}/everything", headers=ben.headers).json() == [b_id]
    # And naming someone else's organization is still a plain 404, as before.
    assert http.get(f"/orgs/{org_b}/everything", headers=ana.headers).status_code == 404


@needs_rls
def test_the_status_check_tells_enforced_from_bypassed(
    engine: Engine, admin_engine: Engine, rls_enforced: bool
) -> None:
    if not rls_enforced:
        pytest.skip("the database user cannot create the unprivileged test role")
    with plain(engine) as db:
        assert rls_status(db) == "enforced"
    with sessionmaker(bind=admin_engine)() as db:  # the test database's owner skips the policies
        assert rls_status(db) == "not_enforced"


def test_migrations_name_the_tables_they_turn_row_level_security_on_for() -> None:
    """Without `only=`, rls_statements() names every table the models know today, including ones
    a later migration creates, so the migration would fail on a fresh database."""
    from pathlib import Path

    versions = Path(__file__).resolve().parents[1] / "alembic" / "versions"
    for migration in sorted(versions.glob("*.py")):
        for line in migration.read_text().splitlines():
            if "rls_statements(" in line or "rls_off_statements(" in line:
                if line.lstrip().startswith(("from ", "import ", "def ", "#")):
                    continue
                assert "only=" in line, f"{migration.name}: {line.strip()}"
