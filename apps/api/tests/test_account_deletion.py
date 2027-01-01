"""Deleting one's own account: everything about the person goes, what others share stays, nobody can
delete anyone else, and when Supabase refuses nothing is deleted at all."""

import json
import uuid
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, func, select, text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session, sessionmaker

from app.api.v1.account import UNDONE, get_sign_ins
from app.core.config import Settings
from app.db.models import (
    AuditLog,
    Conversation,
    DeletedAccount,
    Invitation,
    Membership,
    Organization,
    RateCounter,
    Subscription,
    User,
)
from app.main import app
from app.services.accounts import REMEMBER, SignIns, forget, outlook
from tests.conftest import ON_POSTGRES, Person, World
from tests.member_helpers import join

API = "/api/v1"
SQL = Path(__file__).resolve().parents[3] / "infra" / "supabase" / "delete_own_account.sql"
PersonFactory = Callable[[str], Person]
Factory = sessionmaker[Session]


class Supabase:
    """Stands in for Supabase's Data API."""

    def __init__(self) -> None:
        self.calls: list[httpx.Request] = []
        self.status = 204
        self.down = False

    def answer(self, request: httpx.Request) -> httpx.Response:
        self.calls.append(request)
        if self.down:
            raise httpx.ConnectTimeout("no answer")
        return httpx.Response(self.status)


@pytest.fixture
def supabase(client: TestClient, gh_settings: Settings) -> Supabase:
    fake = Supabase()
    settings = gh_settings.model_copy(
        update={
            "supabase_url": "https://abcd.supabase.co/",
            "supabase_publishable_key": "sb_publishable_x",
        }
    )
    app.dependency_overrides[get_sign_ins] = lambda: SignIns(
        settings, httpx.MockTransport(fake.answer)
    )
    return fake


def leave(client: TestClient, who: Person, email: str | None = None) -> Any:
    return client.post(
        f"{API}/me/deletion", json={"email": email or who.email}, headers=who.headers
    )


def ahead(client: TestClient, who: Person) -> Any:
    res = client.get(f"{API}/me/deletion", headers=who.headers)
    assert res.status_code == 200, res.text
    return res.json()


def count(factory: Factory, model: Any, *where: Any) -> int:
    with factory() as db:
        return db.scalar(select(func.count()).select_from(model).where(*where)) or 0


def set_role(client: TestClient, world: World, who: Person, role: str) -> None:
    res = client.patch(
        f"{API}/orgs/{world.org_id}/members/{who.id}",
        json={"role": role},
        headers=world.owner.headers,
    )
    assert res.status_code == 200, res.text


# ---------- what goes ----------


def test_the_account_goes_with_the_workspace_nobody_else_is_in(
    client: TestClient, world: World, supabase: Supabase, session_factory: Factory
) -> None:
    assert ahead(client, world.owner) == {
        "available": True, "deletes": [{"id": world.org_id, "name": "Acme"}], "leaves": [], "blocked": [],
    }  # fmt: skip
    assert leave(client, world.owner, " OWNER@example.com ").status_code == 204
    for model in (User, Organization, Membership, AuditLog):
        assert count(session_factory, model) == 0, model
    [call] = supabase.calls
    assert str(call.url) == "https://abcd.supabase.co/rest/v1/rpc/delete_own_account"
    assert call.method == "POST" and json.loads(call.content) == {}
    assert call.headers["apikey"] == "sb_publishable_x"
    assert call.headers["authorization"] == world.owner.headers["Authorization"]  # as that person


def test_a_shared_workspace_stays_without_the_persons_address(
    client: TestClient,
    world: World,
    person: PersonFactory,
    supabase: Supabase,
    session_factory: Factory,
) -> None:
    ada = person("ada@example.com")
    join(client, world.org_id, ada, "member", world.owner.headers)
    set_role(client, world, ada, "viewer")
    with session_factory() as db:
        db.add(Conversation(org_id=uuid.UUID(world.org_id), user_id=ada.id, title="Mine"))
        db.add(RateCounter(key=f"user:{ada.id}:api-read", window=1, count=1))
        db.commit()
    assert ahead(client, ada)["leaves"] == [{"id": world.org_id, "name": "Acme"}]

    assert leave(client, ada).status_code == 204
    assert count(session_factory, Organization) == 1
    assert count(session_factory, User) == 1 and count(session_factory, Membership) == 1
    assert count(session_factory, Conversation) == 0
    assert count(session_factory, RateCounter, RateCounter.key.contains(str(ada.id))) == 0
    with session_factory() as db:
        entries = db.scalars(select(AuditLog).order_by(AuditLog.created_at)).all()
    assert "ada@example.com" not in json.dumps([e.details for e in entries])
    changed = next(e for e in entries if e.action == "member.role_changed")
    assert changed.details == {"from": "member", "to": "viewer"}  # what happened is still told
    last = entries[-1]
    assert (last.action, last.actor_id, last.target_id, last.details) == (
        "member.account_deleted",
        None,
        None,
        None,
    )


def test_traces_in_a_workspace_left_long_ago_go_too_and_others_stay(
    client: TestClient,
    world: World,
    person: PersonFactory,
    supabase: Supabase,
    session_factory: Factory,
) -> None:
    ada, bob = person("ada@example.com"), person("bob@example.com")
    for who in (ada, bob):
        join(client, world.org_id, who, "member", world.owner.headers)
        gone = client.delete(
            f"{API}/orgs/{world.org_id}/members/{who.id}", headers=world.owner.headers
        )
        assert gone.status_code == 204
    invited = client.post(
        f"{API}/orgs/{world.org_id}/invitations",
        json={"email": ada.email, "role": "member"},
        headers=world.owner.headers,
    )
    assert invited.status_code == 201, invited.text
    assert ahead(client, ada) == {"available": True, "deletes": [], "leaves": [], "blocked": []}

    assert leave(client, ada).status_code == 204
    assert count(session_factory, Invitation, Invitation.email == ada.email) == 0
    with session_factory() as db:
        told = json.dumps([e.details for e in db.scalars(select(AuditLog))])
    assert "ada@example.com" not in told and "bob@example.com" in told
    assert count(session_factory, User) == 2


# ---------- what stops it ----------


def test_the_only_owner_of_a_shared_workspace_hands_it_over_first(
    client: TestClient,
    world: World,
    person: PersonFactory,
    supabase: Supabase,
    session_factory: Factory,
) -> None:
    ada = person("ada@example.com")
    join(client, world.org_id, ada, "admin", world.owner.headers)
    assert ahead(client, world.owner)["blocked"] == [
        {"id": world.org_id, "name": "Acme", "reason": "only_owner"}
    ]
    refused = leave(client, world.owner)
    assert refused.status_code == 409 and "Acme" in refused.json()["detail"]
    assert count(session_factory, User) == 2 and supabase.calls == []
    set_role(client, world, ada, "owner")
    assert leave(client, world.owner).status_code == 204
    assert ahead(client, ada)["deletes"] == [{"id": world.org_id, "name": "Acme"}]


@pytest.mark.parametrize(
    ("status", "ends", "blocked"),
    [("active", False, True), ("active", True, False), ("canceled", False, False)],
)
def test_a_plan_that_would_go_on_costing_is_cancelled_first(
    status: str,
    ends: bool,
    blocked: bool,
    client: TestClient,
    world: World,
    supabase: Supabase,
    session_factory: Factory,
) -> None:
    now = datetime.now(UTC)
    with session_factory() as db:
        db.add(
            Subscription(
                org_id=uuid.UUID(world.org_id),
                customer_id="ctm_1",
                subscription_id="sub_1",
                plan="team",
                interval="month",
                status=status,
                cancel_at=now if ends else None,
                event_at=now,
            )  # fmt: skip
        )
        db.commit()
    assert [b["reason"] for b in ahead(client, world.owner)["blocked"]] == (
        ["paid_plan"] if blocked else []
    )
    assert leave(client, world.owner).status_code == (409 if blocked else 204)


def test_it_takes_ones_own_address(
    client: TestClient, world: World, supabase: Supabase, session_factory: Factory
) -> None:
    assert leave(client, world.owner, "someone@example.com").status_code == 422
    assert client.post(f"{API}/me/deletion", json={"email": world.owner.email}).status_code == 401
    assert count(session_factory, User) == 1 and supabase.calls == []


@pytest.mark.parametrize(
    ("status", "down", "expected"),
    [(500, False, 502), (401, False, 502), (404, False, 503), (204, True, 502)],
)
def test_nothing_is_deleted_when_supabase_does_not_agree(
    status: int,
    down: bool,
    expected: int,
    client: TestClient,
    world: World,
    supabase: Supabase,
    session_factory: Factory,
) -> None:
    supabase.status, supabase.down = status, down
    res = leave(client, world.owner)
    assert res.status_code == expected and "Nothing was deleted" in res.json()["detail"]
    for model in (User, Organization, Membership):
        assert count(session_factory, model) == 1, model
    assert count(session_factory, DeletedAccount) == 0
    supabase.status, supabase.down = 204, False
    assert leave(client, world.owner).status_code == 204  # and it can be tried again


@pytest.mark.parametrize(
    ("own", "web", "available"),
    [("a", "", True), ("", "b", True), ("a", "b", True), ("", "", False), (None, "b", True)],
)
def test_the_web_apps_key_is_taken_when_the_servers_own_line_is_empty(
    own: str | None, web: str, available: bool, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("SUPABASE_PUBLISHABLE_KEY", raising=False)
    if own is not None:
        monkeypatch.setenv("SUPABASE_PUBLISHABLE_KEY", own)
    monkeypatch.setenv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", web)
    monkeypatch.setenv("SUPABASE_URL", "https://abcd.supabase.co")
    assert SignIns(Settings(_env_file=None)).available is available


def test_the_log_says_that_a_refused_deletion_was_undone(
    client: TestClient, world: World, supabase: Supabase, caplog: pytest.LogCaptureFixture
) -> None:
    """The audit lines are written before Supabase answers, so they need a line that corrects them."""
    supabase.status = 500
    with caplog.at_level("INFO"):
        leave(client, world.owner)
    lines = [r.getMessage() for r in caplog.records]
    assert lines.index(UNDONE) > lines.index("org.deleted")

    caplog.clear()
    supabase.status = 204
    with caplog.at_level("INFO"):
        assert leave(client, world.owner).status_code == 204
    assert UNDONE not in [r.getMessage() for r in caplog.records]


def test_without_the_setting_it_says_so_and_deletes_nothing(
    client: TestClient, world: World, session_factory: Factory
) -> None:
    assert ahead(client, world.owner)["available"] is False
    assert leave(client, world.owner).status_code == 503
    assert count(session_factory, User) == 1


# ---------- afterwards ----------


def test_a_token_that_outlives_the_account_does_not_bring_it_back(
    client: TestClient, world: World, supabase: Supabase, session_factory: Factory
) -> None:
    assert leave(client, world.owner).status_code == 204
    late = client.get(f"{API}/me", headers=world.owner.headers)
    assert late.status_code == 401 and late.json()["detail"] == "This account was deleted"
    assert count(session_factory, User) == 0


def test_the_note_about_a_deleted_account_goes_after_a_week(
    client: TestClient, world: World, supabase: Supabase, session_factory: Factory
) -> None:
    old = uuid.uuid4()
    with session_factory() as db:
        db.add(
            DeletedAccount(
                user_id=old, deleted_at=datetime.now(UTC) - REMEMBER - timedelta(hours=1)
            )
        )
        db.commit()
    assert leave(client, world.owner).status_code == 204
    with session_factory() as db:
        assert list(db.scalars(select(DeletedAccount.user_id))) == [world.owner.id]


@pytest.mark.skipif(not ON_POSTGRES, reason="needs real concurrent connections (PostgreSQL)")
def test_two_owners_who_leave_at_once_do_not_leave_a_workspace_without_one(
    client: TestClient, world: World, person: PersonFactory, session_factory: Factory
) -> None:
    ada, bob = person("ada@example.com"), person("bob@example.com")
    for who in (ada, bob):
        join(client, world.org_id, who, "member", world.owner.headers)
    set_role(client, world, ada, "owner")

    def second() -> list[str]:
        with session_factory() as db:
            return [reason for _, reason in outlook(db, ada.id, lock=True).blocked]

    with session_factory() as first, ThreadPoolExecutor(max_workers=1) as pool:
        user = first.get_one(User, world.owner.id)
        found = outlook(first, user.id, lock=True)
        assert [o.name for o in found.leaves] == ["Acme"]
        forget(first, user, found)
        waiting = pool.submit(second)
        with pytest.raises(TimeoutError):
            waiting.result(timeout=1)
        first.commit()
        assert waiting.result(timeout=10) == ["only_owner"]  # now Ada is the last one


# ---------- the function at Supabase ----------


@pytest.mark.skipif(not ON_POSTGRES, reason="runs the SQL on PostgreSQL")
def test_the_function_deletes_its_caller_and_nobody_else(admin_engine: Engine) -> None:
    ada, bob = uuid.uuid4(), uuid.uuid4()
    with admin_engine.connect() as db:
        outer = db.begin()  # everything here is undone at the end
        db.execute(
            text("DO $$ BEGIN CREATE ROLE anon; EXCEPTION WHEN duplicate_object THEN NULL; END $$")
        )
        db.execute(
            text(
                "DO $$ BEGIN CREATE ROLE authenticated; EXCEPTION WHEN duplicate_object THEN NULL; END $$"
            )
        )
        db.execute(text("CREATE SCHEMA auth"))
        db.execute(text("CREATE TABLE auth.users (id uuid PRIMARY KEY)"))
        db.execute(
            text(
                "CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT NULLIF(current_setting('test.uid', true), '')::uuid $$"
            )
        )
        db.execute(text("GRANT USAGE ON SCHEMA auth, public TO anon, authenticated"))
        for _ in range(2):  # safe to run again
            db.exec_driver_sql(SQL.read_text(encoding="utf-8"))
        db.execute(text("INSERT INTO auth.users VALUES (:a), (:b)"), {"a": ada, "b": bob})

        def call(role: str, uid: str) -> str | None:
            point = db.begin_nested()
            try:
                db.execute(text("SELECT set_config('test.uid', :u, true)"), {"u": uid})
                db.execute(text(f"SET LOCAL ROLE {role}"))
                db.execute(text("SELECT public.delete_own_account()"))
                db.execute(text("RESET ROLE"))
                return None
            except DBAPIError as exc:
                point.rollback()
                return str(getattr(exc.orig, "sqlstate", ""))

        assert call("anon", str(ada)) == "42501"  # not allowed at all
        assert call("authenticated", "") == "42501"  # signed in as nobody
        assert db.scalar(text("SELECT count(*) FROM auth.users")) == 2
        assert call("authenticated", str(ada)) is None
        assert list(db.scalars(text("SELECT id FROM auth.users"))) == [bob]
        outer.rollback()
