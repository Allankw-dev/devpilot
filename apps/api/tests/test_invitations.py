"""Joining a workspace by invitation (docs/INVITATIONS.md)."""

import hashlib
import logging
import smtplib
import uuid
from collections.abc import Callable, Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import Engine, select, update
from sqlalchemy.orm import Session, sessionmaker

from app.api.v1.invitations import get_mailer_dep
from app.core.config import Settings, get_settings
from app.db.models import AuditLog, Invitation, Membership, User
from app.db.tenancy import set_user
from app.main import app
from app.services.email import EmailError, Message, SmtpMailer, one_line
from tests.conftest import ON_POSTGRES, Person, World
from tests.member_helpers import accept, invite, join, token_of

API = "/api/v1"
PersonFactory = Callable[[str], Person]


class FakeMailer:
    def __init__(self) -> None:
        self.sent: list[Message] = []
        self.fail: EmailError | None = None

    def send(self, message: Message) -> None:
        if self.fail:
            raise self.fail
        self.sent.append(message)


@pytest.fixture
def mailer(client: TestClient) -> Iterator[FakeMailer]:
    fake = FakeMailer()
    app.dependency_overrides[get_mailer_dep] = lambda: fake
    yield fake


def use(settings: Settings, **changes: Any) -> Settings:
    changed = settings.model_copy(update=changes)
    app.dependency_overrides[get_settings] = lambda: changed
    return changed


def members(client: TestClient, world: World) -> set[tuple[str, str]]:
    rows = client.get(f"{API}/orgs/{world.org_id}/members", headers=world.owner.headers).json()
    return {(r["email"], r["role"]) for r in rows}


def pending(client: TestClient, world: World) -> list[dict[str, Any]]:
    res = client.get(f"{API}/orgs/{world.org_id}/invitations", headers=world.owner.headers)
    assert res.status_code == 200, res.text
    rows: list[dict[str, Any]] = res.json()
    return rows


def stored(factory: sessionmaker[Session], email: str) -> Invitation:
    with factory() as s:
        inv = s.scalar(select(Invitation).where(Invitation.email == email))
        assert inv is not None
        return inv


# ---------- inviting and accepting ----------


def test_an_invited_person_joins_with_the_role_they_were_invited_with(
    client: TestClient, world: World, person: PersonFactory, session_factory: sessionmaker[Session]
) -> None:
    grace = person("grace@example.com")
    sent = invite(client, world.org_id, "Grace@Example.com", "viewer", world.owner.headers)
    assert sent.status_code == 201, sent.text
    body = sent.json()
    assert body["invitation"]["email"] == "grace@example.com"  # stored as sign-in stores it
    assert body["invitation"]["role"] == "viewer" and body["invitation"]["expired"] is False
    assert body["invitation"]["invited_by"] == "owner@example.com"
    assert body["link"].startswith("http://localhost:3000/invite#")  # the first CORS origin
    assert body["email_sent"] is False and body["email_error"] is None  # no email set up
    assert [r["email"] for r in pending(client, world)] == ["grace@example.com"]

    res = accept(client, token_of(sent), grace)
    assert res.status_code == 200, res.text
    assert res.json() == {"org_id": world.org_id, "org_name": "Acme", "role": "viewer"}
    assert ("grace@example.com", "viewer") in members(client, world)
    assert pending(client, world) == []
    me = client.get(f"{API}/me", headers=grace.headers).json()
    assert [o["id"] for o in me["organizations"]] == [world.org_id]
    inv = stored(session_factory, "grace@example.com")
    assert inv.accepted_by == grace.id and inv.accepted_at is not None


def test_only_the_hash_of_the_link_is_stored(
    client: TestClient, world: World, session_factory: sessionmaker[Session]
) -> None:
    token = token_of(invite(client, world.org_id, "g@example.com", "member", world.owner.headers))
    assert len(token) >= 40
    inv = stored(session_factory, "g@example.com")
    assert inv.token_hash == hashlib.sha256(token.encode()).hexdigest()
    assert token not in repr([getattr(inv, c) for c in Invitation.__table__.columns.keys()])


def test_the_link_uses_web_app_url_when_set(
    client: TestClient, world: World, gh_settings: Settings
) -> None:
    use(gh_settings, web_app_url="https://app.devpilot.example/")
    sent = invite(client, world.org_id, "g@example.com", "member", world.owner.headers)
    assert sent.json()["link"].startswith("https://app.devpilot.example/invite#")


def test_someone_signed_in_with_another_email_cannot_use_the_link(
    client: TestClient, world: World, person: PersonFactory
) -> None:
    mallory = person("mallory@example.com")
    sent = invite(client, world.org_id, "grace@example.com", "admin", world.owner.headers)
    res = accept(client, token_of(sent), mallory)
    assert res.status_code == 404 and "different email address" in res.json()["detail"]
    assert all(email != "mallory@example.com" for email, _ in members(client, world))
    assert len(pending(client, world)) == 1  # still open for Grace


@pytest.mark.parametrize("token", ["x" * 43, "A" * 20])
def test_a_made_up_link_does_nothing(
    client: TestClient, world: World, person: PersonFactory, token: str
) -> None:
    invite(client, world.org_id, "grace@example.com", "member", world.owner.headers)
    assert accept(client, token, person("grace@example.com")).status_code == 404


@pytest.mark.parametrize("token", ["short", "has spaces in it, quite long", "x" * 129, "ü" * 30])
def test_malformed_links_are_refused(client: TestClient, person: PersonFactory, token: str) -> None:
    assert accept(client, token, person("grace@example.com")).status_code == 422


def test_accepting_needs_a_signed_in_user(client: TestClient) -> None:
    assert client.post(f"{API}/invitations/accept", json={"token": "x" * 43}).status_code == 401


def test_clicking_the_link_again_after_joining_is_fine_but_not_after_leaving(
    client: TestClient, world: World, person: PersonFactory
) -> None:
    grace = person("grace@example.com")
    token = token_of(invite(client, world.org_id, grace.email, "member", world.owner.headers))
    assert accept(client, token, grace).status_code == 200
    assert accept(client, token, grace).status_code == 200
    left = client.delete(f"{API}/orgs/{world.org_id}/members/{grace.id}", headers=grace.headers)
    assert left.status_code == 204
    assert accept(client, token, grace).status_code == 404  # leaving needs a new invitation


def test_an_expired_invitation_says_so_and_inviting_again_renews_it(
    client: TestClient, world: World, person: PersonFactory, session_factory: sessionmaker[Session]
) -> None:
    grace = person("grace@example.com")
    token = token_of(invite(client, world.org_id, grace.email, "member", world.owner.headers))
    with session_factory() as s:
        s.execute(update(Invitation).values(expires_at=datetime.now(UTC) - timedelta(minutes=1)))
        s.commit()
    res = accept(client, token, grace)
    assert res.status_code == 410 and "expired" in res.json()["detail"]
    assert pending(client, world)[0]["expired"] is True

    again = invite(client, world.org_id, grace.email, "member", world.owner.headers)
    assert again.status_code == 201 and again.json()["invitation"]["expired"] is False
    assert accept(client, token, grace).status_code == 404  # the old link was replaced
    assert accept(client, token_of(again), grace).status_code == 200


def test_inviting_again_replaces_the_link_and_role(
    client: TestClient, world: World, person: PersonFactory, session_factory: sessionmaker[Session]
) -> None:
    grace = person("grace@example.com")
    first = token_of(invite(client, world.org_id, grace.email, "viewer", world.owner.headers))
    second = token_of(invite(client, world.org_id, grace.email, "admin", world.owner.headers))
    assert first != second and len(pending(client, world)) == 1
    assert accept(client, first, grace).status_code == 404
    assert accept(client, second, grace).json()["role"] == "admin"
    with session_factory() as s:
        actions = s.scalars(select(AuditLog.action).order_by(AuditLog.created_at)).all()
    assert actions[-3:] == ["invitation.created", "invitation.resent", "invitation.accepted"]


def test_a_withdrawn_invitation_stops_working(
    client: TestClient, world: World, person: PersonFactory
) -> None:
    grace = person("grace@example.com")
    sent = invite(client, world.org_id, grace.email, "member", world.owner.headers)
    inv_id = sent.json()["invitation"]["id"]
    url = f"{API}/orgs/{world.org_id}/invitations/{inv_id}"
    assert client.delete(url, headers=world.owner.headers).status_code == 204
    assert client.delete(url, headers=world.owner.headers).status_code == 404
    assert pending(client, world) == []
    assert accept(client, token_of(sent), grace).status_code == 404


def test_someone_already_in_the_workspace_cannot_be_invited(
    client: TestClient, world: World, person: PersonFactory
) -> None:
    grace = person("grace@example.com")
    assert join(client, world.org_id, grace, "member", world.owner.headers).status_code == 200
    res = invite(client, world.org_id, grace.email, "admin", world.owner.headers)
    assert res.status_code == 409 and "already a member" in res.json()["detail"]
    owner_again = invite(client, world.org_id, world.owner.email, "member", world.owner.headers)
    assert owner_again.status_code == 409


# ---------- who may do what ----------


def test_admins_invite_members_and_viewers_and_only_owners_invite_admins(
    client: TestClient, world: World, person: PersonFactory
) -> None:
    admin = person("admin@example.com")
    join(client, world.org_id, admin, "admin", world.owner.headers)
    for role in ("admin", "owner"):
        res = invite(client, world.org_id, "x@example.com", role, admin.headers)
        assert res.status_code == 403
    assert invite(client, world.org_id, "x@example.com", "member", admin.headers).status_code == 201

    # an owner's invitation of an admin can't be rewritten or withdrawn by an admin
    sent = invite(client, world.org_id, "boss@example.com", "admin", world.owner.headers)
    assert invite(client, world.org_id, "boss@example.com", "viewer", admin.headers).status_code == 403
    inv = f"{API}/orgs/{world.org_id}/invitations/{sent.json()['invitation']['id']}"
    assert client.delete(inv, headers=admin.headers).status_code == 403


@pytest.mark.parametrize("role", ["member", "viewer"])
def test_members_and_viewers_cannot_see_or_send_invitations(
    client: TestClient, world: World, person: PersonFactory, role: str
) -> None:
    who = person(f"{role}@example.com")
    join(client, world.org_id, who, role, world.owner.headers)
    base = f"{API}/orgs/{world.org_id}/invitations"
    assert client.get(base, headers=who.headers).status_code == 403
    assert invite(client, world.org_id, "x@example.com", "viewer", who.headers).status_code == 403


def test_another_workspace_cannot_see_or_withdraw_invitations(
    client: TestClient, world: World, person: PersonFactory
) -> None:
    sent = invite(client, world.org_id, "grace@example.com", "member", world.owner.headers)
    mallory = person("mallory@example.com")
    own = client.post(f"{API}/orgs", json={"name": "Evil"}, headers=mallory.headers).json()
    base = f"{API}/orgs/{world.org_id}/invitations"
    assert client.get(base, headers=mallory.headers).status_code == 404
    inv_id = sent.json()["invitation"]["id"]
    # through their own workspace, the id is simply not there
    other = f"{API}/orgs/{own['id']}/invitations/{inv_id}"
    assert client.delete(other, headers=mallory.headers).status_code == 404
    assert len(pending(client, world)) == 1


# ---------- email ----------


def test_the_invitation_is_emailed_when_email_is_set_up(
    client: TestClient, world: World, mailer: FakeMailer
) -> None:
    sent = invite(client, world.org_id, "grace@example.com", "member", world.owner.headers)
    assert sent.status_code == 201
    assert sent.json()["email_sent"] is True and sent.json()["email_error"] is None
    [message] = mailer.sent
    assert message.to == "grace@example.com"
    assert message.subject == "owner@example.com invited you to Acme on DevPilot AI"
    assert sent.json()["link"] in message.body
    assert "grace@example.com" in message.body and "as member" in message.body


def test_a_failed_email_still_saves_the_invitation_and_says_so(
    client: TestClient, world: World, mailer: FakeMailer, person: PersonFactory
) -> None:
    mailer.fail = EmailError("The email could not be sent.")
    sent = invite(client, world.org_id, "grace@example.com", "member", world.owner.headers)
    assert sent.status_code == 201
    assert sent.json()["email_sent"] is False
    assert sent.json()["email_error"] == "The email could not be sent."
    assert accept(client, token_of(sent), person("grace@example.com")).status_code == 200


def test_one_line_flattens_and_bounds_typed_text() -> None:
    assert one_line("Acme\r\nBcc: x@evil.example") == "Acme Bcc: x@evil.example"
    assert one_line("a" * 500, 10) == "a" * 9 + "…"


class FakeSmtp:
    instances: list["FakeSmtp"] = []
    fail_login = False

    def __init__(self, host: str, port: int, timeout: float, **_: Any) -> None:
        self.host, self.port, self.timeout = host, port, timeout
        self.calls: list[str] = []
        self.messages: list[Any] = []
        FakeSmtp.instances.append(self)

    def __enter__(self) -> "FakeSmtp":
        return self

    def __exit__(self, *_: Any) -> None:
        self.calls.append("quit")

    def starttls(self, context: Any = None) -> None:
        self.calls.append("starttls")

    def login(self, user: str, password: str) -> None:
        if FakeSmtp.fail_login:
            raise smtplib.SMTPAuthenticationError(535, b"bad credentials for re_secret")
        self.calls.append(f"login:{user}:{password}")

    def send_message(self, msg: Any) -> None:
        self.messages.append(msg)


def smtp_settings(**over: Any) -> Settings:
    base: dict[str, Any] = {
        "smtp_host": "smtp.resend.com",
        "smtp_port": 587,
        "smtp_username": "resend",
        "smtp_password": SecretStr("re_secret_key"),
        "email_from": "DevPilot <invites@devpilot.example>",
    }
    return Settings(_env_file=None, **{**base, **over})


@pytest.fixture
def fake_smtp(monkeypatch: pytest.MonkeyPatch) -> type[FakeSmtp]:
    FakeSmtp.instances, FakeSmtp.fail_login = [], False
    monkeypatch.setattr(smtplib, "SMTP", FakeSmtp)
    monkeypatch.setattr(smtplib, "SMTP_SSL", FakeSmtp)
    return FakeSmtp


def test_smtp_upgrades_to_tls_logs_in_and_sends_plain_text(fake_smtp: type[FakeSmtp]) -> None:
    SmtpMailer(smtp_settings()).send(
        Message(to="grace@example.com", subject="Hi\nBcc: x@evil.example", body="Hello")
    )
    [server] = fake_smtp.instances
    assert (server.host, server.port) == ("smtp.resend.com", 587)
    assert server.calls == ["starttls", "login:resend:re_secret_key", "quit"]
    [msg] = server.messages
    assert msg["To"] == "grace@example.com"
    assert msg["From"] == "DevPilot <invites@devpilot.example>"
    assert msg["Subject"] == "Hi Bcc: x@evil.example"  # one line: no injected header
    assert msg["Bcc"] is None
    assert msg.get_content_type() == "text/plain"


def test_smtp_over_ssl_skips_starttls(fake_smtp: type[FakeSmtp]) -> None:
    SmtpMailer(smtp_settings(smtp_security="ssl", smtp_port=465)).send(
        Message(to="g@example.com", subject="s", body="b")
    )
    [server] = fake_smtp.instances
    assert server.port == 465 and "starttls" not in server.calls


def test_a_refused_login_is_a_safe_error_and_logs_nothing_secret(
    fake_smtp: type[FakeSmtp], caplog: pytest.LogCaptureFixture
) -> None:
    fake_smtp.fail_login = True
    with caplog.at_level(logging.DEBUG), pytest.raises(EmailError) as err:
        SmtpMailer(smtp_settings()).send(Message(to="grace@example.com", subject="s", body="b"))
    assert "credentials" in str(err.value) and "re_secret" not in str(err.value)
    text = " ".join(r.getMessage() for r in caplog.records)
    assert "re_secret" not in text and "grace@example.com" not in text


def test_an_unreachable_server_is_a_safe_error(monkeypatch: pytest.MonkeyPatch) -> None:
    def refuse(*_: Any, **__: Any) -> None:
        raise ConnectionRefusedError("[Errno 111] smtp.internal:587")

    monkeypatch.setattr(smtplib, "SMTP", refuse)
    with pytest.raises(EmailError) as err:
        SmtpMailer(smtp_settings()).send(Message(to="g@example.com", subject="s", body="b"))
    assert str(err.value) == "The email could not be sent."


def test_email_is_off_without_a_host_and_sender() -> None:
    assert not Settings(_env_file=None).email_configured
    assert not Settings(_env_file=None, smtp_host="smtp.resend.com").email_configured
    assert smtp_settings().email_configured


def test_the_link_secret_is_never_logged(
    client: TestClient, world: World, person: PersonFactory, caplog: pytest.LogCaptureFixture
) -> None:
    with caplog.at_level(logging.DEBUG):
        sent = invite(client, world.org_id, "grace@example.com", "member", world.owner.headers)
        token = token_of(sent)
        accept(client, token, person("grace@example.com"))
    assert token not in " ".join(r.getMessage() for r in caplog.records)


# ---------- limits ----------


def test_inviting_is_rate_limited_per_admin_and_per_workspace(
    client: TestClient, world: World, gh_settings: Settings
) -> None:
    use(gh_settings, invite_rate_limit_per_minute=2)
    for n in range(2):
        assert invite(client, world.org_id, f"{n}@x.example", "member", world.owner.headers).status_code == 201
    third = invite(client, world.org_id, "2@x.example", "member", world.owner.headers)
    assert third.status_code == 429 and "Retry-After" in third.headers


def test_a_workspace_has_a_daily_invitation_cap(
    client: TestClient, world: World, gh_settings: Settings
) -> None:
    use(gh_settings, invite_org_daily_limit=1)
    assert invite(client, world.org_id, "a@x.example", "member", world.owner.headers).status_code == 201
    res = invite(client, world.org_id, "b@x.example", "member", world.owner.headers)
    assert res.status_code == 429 and "tomorrow" in res.json()["detail"]


def test_pending_invitations_hold_a_place_under_the_plan(
    client: TestClient,
    world: World,
    gh_settings: Settings,
    person: PersonFactory,
    session_factory: sessionmaker[Session],
) -> None:
    use(gh_settings, billing_provider="paddle")  # Free: 3 members
    a = invite(client, world.org_id, "a@x.example", "member", world.owner.headers)
    assert invite(client, world.org_id, "b@x.example", "member", world.owner.headers).status_code == 201
    full = invite(client, world.org_id, "c@x.example", "member", world.owner.headers)
    assert full.status_code == 402 and "pending invitations" in full.json()["detail"]

    # withdrawing one frees its place
    inv = f"{API}/orgs/{world.org_id}/invitations/{a.json()['invitation']['id']}"
    client.delete(inv, headers=world.owner.headers)
    assert invite(client, world.org_id, "c@x.example", "member", world.owner.headers).status_code == 201

    # an expired invitation holds no place
    with session_factory() as s:
        s.execute(
            update(Invitation)
            .where(Invitation.email == "c@x.example")
            .values(expires_at=datetime.now(UTC) - timedelta(minutes=1))
        )
        s.commit()
    assert invite(client, world.org_id, "d@x.example", "member", world.owner.headers).status_code == 201

    # full again: renewing a pending one keeps its place, renewing the expired one needs a new place
    assert invite(client, world.org_id, "b@x.example", "viewer", world.owner.headers).status_code == 201
    renewed = invite(client, world.org_id, "c@x.example", "member", world.owner.headers)
    assert renewed.status_code == 402 and "pending invitations" in renewed.json()["detail"]


def test_accepting_into_a_full_workspace_is_refused(
    client: TestClient,
    world: World,
    gh_settings: Settings,
    person: PersonFactory,
) -> None:
    settings = use(gh_settings, billing_provider="paddle", plan_free_members=3)
    a, b = person("a@x.example"), person("b@x.example")
    sent_a = invite(client, world.org_id, a.email, "member", world.owner.headers)
    sent_b = invite(client, world.org_id, b.email, "member", world.owner.headers)
    assert accept(client, token_of(sent_a), a).status_code == 200  # its own place
    use(settings, plan_free_members=2)  # the limit drops (a downgrade, a changed setting)
    res = accept(client, token_of(sent_b), b)
    assert res.status_code == 402
    assert (b.email, "member") not in members(client, world)


# ---------- the database's own guard ----------


@pytest.mark.skipif(not ON_POSTGRES, reason="row-level security needs PostgreSQL")
def test_a_person_sees_only_invitations_sent_to_their_own_address(
    engine: Engine,
    client: TestClient,
    world: World,
    person: PersonFactory,
    rls_enforced: bool,
) -> None:
    if not rls_enforced:
        pytest.skip("the database user cannot create the unprivileged test role")
    grace, mallory = person("grace@example.com"), person("mallory@example.com")
    invite(client, world.org_id, grace.email, "member", world.owner.headers)
    plain = sessionmaker(bind=engine, expire_on_commit=False)
    with plain() as db:
        assert db.scalars(select(Invitation)).all() == []  # no identity: nothing
    with plain() as db:
        set_user(db, mallory.id)
        assert db.scalars(select(Invitation)).all() == []
    with plain() as db:
        set_user(db, grace.id)
        assert [i.email for i in db.scalars(select(Invitation))] == ["grace@example.com"]
        assert db.scalars(select(Membership)).all() == []  # and still no workspace data
        assert db.scalar(select(User.email).where(User.id == grace.id)) == "grace@example.com"


def test_an_invitation_goes_with_its_workspace(
    client: TestClient, world: World, session_factory: sessionmaker[Session]
) -> None:
    invite(client, world.org_id, "grace@example.com", "member", world.owner.headers)
    assert client.delete(f"{API}/orgs/{world.org_id}", headers=world.owner.headers).status_code == 204
    with session_factory() as s:
        assert s.scalars(select(Invitation)).all() == []


def test_unknown_ids_are_404(client: TestClient, world: World) -> None:
    url = f"{API}/orgs/{world.org_id}/invitations/{uuid.uuid4()}"
    assert client.delete(url, headers=world.owner.headers).status_code == 404
