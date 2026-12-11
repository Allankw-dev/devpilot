"""Plans and billing through Paddle (docs/BILLING.md): webhooks, plan limits and the routes."""

import hashlib
import hmac
import json
import time
import uuid
from collections.abc import Callable, Iterator
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.api.v1.billing import get_paddle_client
from app.core.config import Settings, get_settings
from app.db.models import (
    AuditLog,
    GithubInstallation,
    Repository,
    RepositoryIndex,
    Subscription,
)
from app.main import app
from app.services.billing.paddle import PaddleClient, PaddleError, valid_signature
from app.services.billing.plans import (
    check_repo_room,
    current_plan,
    limits_for,
)
from app.services.limits import enforce_org_daily
from app.services.llm import CallContext
from app.services.llm.errors import LLMBudgetExhausted
from app.services.llm.factory import build_token_budget
from tests.conftest import Person, World

API = "/api/v1"
SECRET = "pdl_ntfset_test_secret_0123456789"
PRICES = {
    "paddle_price_starter_monthly": "pri_starter_m",
    "paddle_price_starter_yearly": "pri_starter_y",
    "paddle_price_team_monthly": "pri_team_m",
    "paddle_price_team_yearly": "pri_team_y",
}


class FakePaddle:
    def __init__(self) -> None:
        self.checkouts: list[dict[str, Any]] = []
        self.changes: list[tuple[str, str]] = []
        self.fail: PaddleError | None = None

    def create_checkout(self, *, price_id: str, org_id: uuid.UUID, customer_id: str | None) -> str:
        if self.fail:
            raise self.fail
        self.checkouts.append({"price_id": price_id, "org_id": org_id, "customer_id": customer_id})
        return "txn_01test"

    def change_price(self, subscription_id: str, price_id: str) -> None:
        if self.fail:
            raise self.fail
        self.changes.append((subscription_id, price_id))

    def portal_url(self, customer_id: str, subscription_id: str | None) -> str:
        if self.fail:
            raise self.fail
        return f"https://customer-portal.paddle.com/cpl_x?token=t&c={customer_id}"


@pytest.fixture
def billing_settings(gh_settings: Settings) -> Settings:
    return gh_settings.model_copy(
        update={
            "billing_provider": "paddle",
            "paddle_api_key": SecretStr("pdl_sdbx_apikey_test"),
            "paddle_webhook_secret": SecretStr(SECRET),
            "paddle_client_token": "test_client_token",
            **PRICES,
        }
    )


@pytest.fixture
def paddle(client: TestClient, billing_settings: Settings) -> Iterator[FakePaddle]:
    fake = FakePaddle()
    app.dependency_overrides[get_settings] = lambda: billing_settings
    app.dependency_overrides[get_paddle_client] = lambda: fake
    yield fake


def sign(body: bytes, *, secret: str = SECRET, ts: int | None = None) -> str:
    stamp = str(int(time.time()) if ts is None else ts)
    digest = hmac.new(secret.encode(), stamp.encode() + b":" + body, hashlib.sha256).hexdigest()
    return f"ts={stamp};h1={digest}"


def event(
    org_id: str,
    *,
    status: str = "active",
    price: str = "pri_team_m",
    sub: str = "sub_01",
    at: datetime | None = None,
    event_type: str = "subscription.updated",
    event_id: str | None = None,
    cancel_at: str | None = None,
) -> dict[str, Any]:
    return {
        "event_id": event_id or f"evt_{uuid.uuid4().hex[:26]}",
        "event_type": event_type,
        "occurred_at": (at or datetime.now(UTC)).isoformat(),
        "notification_id": "ntf_x",
        "data": {
            "id": sub,
            "status": status,
            "customer_id": "ctm_01",
            "custom_data": {"org_id": org_id},
            "items": [{"price": {"id": price}, "quantity": 1}],
            "current_billing_period": {
                "starts_at": "2026-12-01T00:00:00Z",
                "ends_at": "2027-01-01T00:00:00Z",
            },
            "scheduled_change": (
                {"action": "cancel", "effective_at": cancel_at} if cancel_at else None
            ),
        },
    }


def send(client: TestClient, payload: dict[str, Any], **sign_kw: Any) -> Any:
    body = json.dumps(payload).encode()
    return client.post(
        f"{API}/webhooks/paddle",
        content=body,
        headers={"Paddle-Signature": sign(body, **sign_kw), "Content-Type": "application/json"},
    )


def stored(factory: sessionmaker[Session], org_id: str) -> Subscription | None:
    with factory() as s:
        return s.get(Subscription, uuid.UUID(org_id))


def add(client: TestClient, world: World, who: Person, role: str = "member") -> Any:
    return client.post(
        f"{API}/orgs/{world.org_id}/members",
        json={"email": who.email, "role": role},
        headers=world.owner.headers,
    )


# ---------- the signature ----------


def test_a_correct_signature_is_accepted() -> None:
    body = b'{"a":1}'
    assert valid_signature(SECRET, body, sign(body), tolerance_seconds=300)


@pytest.mark.parametrize(
    "header",
    [
        None,
        "",
        "ts=123",
        "h1=abc",
        "ts=abc;h1=abc",
        "ts=;h1=",
        "garbage",
        "ts=1;h1=éé",  # non-ASCII: refused, not a 500
    ],
)
def test_malformed_signatures_are_refused(header: str | None) -> None:
    assert not valid_signature(SECRET, b"{}", header, tolerance_seconds=10**10)


def test_a_signature_with_another_secret_or_body_is_refused() -> None:
    body = b'{"a":1}'
    assert not valid_signature(SECRET, body, sign(body, secret="other"), tolerance_seconds=300)
    assert not valid_signature(SECRET, b'{"a":2}', sign(body), tolerance_seconds=300)


def test_old_and_future_timestamps_are_refused() -> None:
    body = b"{}"
    now = 1_800_000_000
    assert valid_signature(SECRET, body, sign(body, ts=now - 299), tolerance_seconds=300, now=now)
    assert not valid_signature(
        SECRET, body, sign(body, ts=now - 301), tolerance_seconds=300, now=now
    )
    assert not valid_signature(
        SECRET, body, sign(body, ts=now + 301), tolerance_seconds=300, now=now
    )


def test_any_matching_signature_counts_while_a_secret_is_rotated() -> None:
    body = b"{}"
    good = sign(body)
    ts, h1 = good.split(";")
    assert valid_signature(SECRET, body, f"{ts};h1=0000;{h1}", tolerance_seconds=300)


# ---------- the webhook ----------


def test_the_webhook_is_off_without_billing(client: TestClient, world: World) -> None:
    assert send(client, event(world.org_id)).status_code == 503


def test_an_unsigned_event_changes_nothing(
    client: TestClient, world: World, paddle: FakePaddle, session_factory: sessionmaker[Session]
) -> None:
    body = json.dumps(event(world.org_id)).encode()
    res = client.post(
        f"{API}/webhooks/paddle", content=body, headers={"Paddle-Signature": "ts=1;h1=00"}
    )
    assert res.status_code == 401
    assert stored(session_factory, world.org_id) is None


def test_a_paid_subscription_puts_the_workspace_on_its_plan(
    client: TestClient, world: World, paddle: FakePaddle, session_factory: sessionmaker[Session]
) -> None:
    res = send(client, event(world.org_id, event_type="subscription.created"))
    assert res.status_code == 200 and res.json() == {"status": "applied"}
    sub = stored(session_factory, world.org_id)
    assert sub is not None
    assert (sub.plan, sub.interval, sub.status, sub.customer_id) == ("team", "month", "active",
                                                                      "ctm_01")
    with session_factory() as s:
        assert current_plan(s, uuid.UUID(world.org_id)) == "team"
        actions = s.scalars(select(AuditLog.action)).all()
    assert "billing.subscription_changed" in actions


def test_a_repeated_event_is_applied_once(
    client: TestClient, world: World, paddle: FakePaddle
) -> None:
    payload = event(world.org_id, event_id="evt_same")
    assert send(client, payload).json() == {"status": "applied"}
    assert send(client, payload).json() == {"status": "duplicate"}


def test_an_older_event_arriving_late_is_ignored(
    client: TestClient, world: World, paddle: FakePaddle, session_factory: sessionmaker[Session]
) -> None:
    now = datetime.now(UTC)
    send(client, event(world.org_id, status="active", at=now))
    res = send(client, event(world.org_id, status="past_due", at=now - timedelta(minutes=5)))
    assert res.json() == {"status": "stale"}
    sub = stored(session_factory, world.org_id)
    assert sub is not None and sub.status == "active"


def test_a_cancellation_takes_the_plan_away_when_it_takes_effect(
    client: TestClient, world: World, paddle: FakePaddle, session_factory: sessionmaker[Session]
) -> None:
    now = datetime.now(UTC)
    send(client, event(world.org_id, at=now - timedelta(minutes=2),
                       cancel_at="2027-01-01T00:00:00Z"))
    sub = stored(session_factory, world.org_id)
    assert sub is not None and sub.cancel_at is not None  # scheduled: still paid until then
    with session_factory() as s:
        assert current_plan(s, uuid.UUID(world.org_id)) == "team"
    send(client, event(world.org_id, status="canceled", at=now,
                       event_type="subscription.canceled"))
    with session_factory() as s:
        assert current_plan(s, uuid.UUID(world.org_id)) == "free"


def test_a_failed_payment_keeps_the_plan_while_paddle_retries(
    client: TestClient, world: World, paddle: FakePaddle, session_factory: sessionmaker[Session]
) -> None:
    send(client, event(world.org_id, status="past_due"))
    with session_factory() as s:
        assert current_plan(s, uuid.UUID(world.org_id)) == "team"


def test_another_subscription_ending_does_not_downgrade_the_workspace(
    client: TestClient, world: World, paddle: FakePaddle, session_factory: sessionmaker[Session]
) -> None:
    send(client, event(world.org_id, sub="sub_current"))
    res = send(client, event(world.org_id, sub="sub_duplicate", status="canceled"))
    assert res.json() == {"status": "other_subscription"}
    sub = stored(session_factory, world.org_id)
    assert sub is not None and (sub.subscription_id, sub.status) == ("sub_current", "active")


@pytest.mark.parametrize(
    ("change", "outcome"),
    [
        ({"price": "pri_unknown"}, "unknown_price"),
        ({"status": "exploded"}, "unreadable"),
    ],
)
def test_events_it_cannot_use_are_ignored_not_errors(
    client: TestClient,
    world: World,
    paddle: FakePaddle,
    session_factory: sessionmaker[Session],
    change: dict[str, Any],
    outcome: str,
) -> None:
    res = send(client, event(world.org_id, **change))
    assert res.status_code == 200 and res.json() == {"status": outcome}
    assert stored(session_factory, world.org_id) is None


def test_an_event_without_a_workspace_or_for_a_deleted_one_is_ignored(
    client: TestClient, paddle: FakePaddle, world: World
) -> None:
    assert send(client, event("not-a-uuid")).json() == {"status": "unreadable"}
    assert send(client, event(str(uuid.uuid4()))).json() == {"status": "unknown_workspace"}


def test_other_event_types_are_acknowledged_and_ignored(
    client: TestClient, paddle: FakePaddle, world: World
) -> None:
    payload = event(world.org_id, event_type="transaction.completed")
    assert send(client, payload).json() == {"status": "ignored"}


# ---------- reading the plan ----------


def billing(client: TestClient, world: World, who: Person | None = None) -> dict[str, Any]:
    res = client.get(f"{API}/orgs/{world.org_id}/billing", headers=(who or world.owner).headers)
    assert res.status_code == 200, res.text
    data: dict[str, Any] = res.json()
    return data


def test_without_billing_nothing_is_limited_by_plan(client: TestClient, world: World) -> None:
    data = billing(client, world)
    assert data["enabled"] is False and data["limits"] is None and data["checkout"] is None


def test_a_new_workspace_is_on_free_with_the_free_limits(
    client: TestClient, world: World, paddle: FakePaddle
) -> None:
    data = billing(client, world)
    assert data["enabled"] is True and data["plan"] == "free"
    assert data["limits"] == {"members": 3, "repos": 1, "daily_tokens": 100_000,
                              "daily_requests": 30}
    assert data["usage"]["members"] == 1
    assert data["checkout"] == {"environment": "sandbox", "client_token": "test_client_token"}
    assert [p["name"] for p in data["plans"]] == ["free", "starter", "team"]
    assert all(p["available"] for p in data["plans"])
    assert "api_key" not in json.dumps(data) and "pdl_sdbx" not in json.dumps(data)


def test_the_approved_plan_limits_are_the_defaults(gh_settings: Settings) -> None:
    team = limits_for(gh_settings, "team")
    starter = limits_for(gh_settings, "starter")
    assert (starter.members, starter.repos, starter.daily_tokens, starter.daily_requests) == (
        5, 5, 300_000, 300)
    assert (team.members, team.repos, team.daily_tokens, team.daily_requests) == (
        15, 25, 1_000_000, 1_500)


def test_members_can_read_the_plan_but_not_manage_it(
    client: TestClient, world: World, paddle: FakePaddle, person: Callable[[str], Person]
) -> None:
    viewer = person("viewer@example.com")
    assert add(client, world, viewer, "viewer").status_code == 201
    assert billing(client, world, viewer)["can_manage"] is False
    assert billing(client, world)["can_manage"] is True
    res = client.post(
        f"{API}/orgs/{world.org_id}/billing/checkout",
        json={"plan": "team"},
        headers=viewer.headers,
    )
    assert res.status_code == 403
    assert paddle.checkouts == []


# ---------- checkout, changing plan, the portal ----------


def test_a_checkout_is_stamped_with_the_workspace_on_the_server(
    client: TestClient, world: World, paddle: FakePaddle, session_factory: sessionmaker[Session]
) -> None:
    res = client.post(
        f"{API}/orgs/{world.org_id}/billing/checkout",
        json={"plan": "starter", "interval": "year"},
        headers=world.owner.headers,
    )
    assert res.status_code == 200 and res.json() == {"transaction_id": "txn_01test"}
    assert paddle.checkouts == [
        {"price_id": "pri_starter_y", "org_id": uuid.UUID(world.org_id), "customer_id": None}
    ]
    with session_factory() as s:
        assert "billing.checkout_started" in s.scalars(select(AuditLog.action)).all()


def test_a_body_cannot_choose_another_workspace_or_price(
    client: TestClient, world: World, paddle: FakePaddle
) -> None:
    res = client.post(
        f"{API}/orgs/{world.org_id}/billing/checkout",
        json={"plan": "team", "org_id": str(uuid.uuid4()), "price_id": "pri_free_lunch"},
        headers=world.owner.headers,
    )
    assert res.status_code == 200
    assert paddle.checkouts[0]["org_id"] == uuid.UUID(world.org_id)
    assert paddle.checkouts[0]["price_id"] == "pri_team_m"


def test_a_subscribed_workspace_changes_plan_instead_of_checking_out_again(
    client: TestClient, world: World, paddle: FakePaddle
) -> None:
    send(client, event(world.org_id, price="pri_starter_m"))
    checkout = client.post(
        f"{API}/orgs/{world.org_id}/billing/checkout",
        json={"plan": "team"},
        headers=world.owner.headers,
    )
    assert checkout.status_code == 409
    change = client.post(
        f"{API}/orgs/{world.org_id}/billing/plan",
        json={"plan": "team", "interval": "month"},
        headers=world.owner.headers,
    )
    assert change.status_code == 202
    assert paddle.changes == [("sub_01", "pri_team_m")]
    same = client.post(
        f"{API}/orgs/{world.org_id}/billing/plan",
        json={"plan": "starter", "interval": "month"},
        headers=world.owner.headers,
    )
    assert same.status_code == 409  # the webhook hasn't moved it yet: still Starter monthly


def test_changing_plan_needs_a_subscription_in_good_standing(
    client: TestClient, world: World, paddle: FakePaddle
) -> None:
    url = f"{API}/orgs/{world.org_id}/billing/plan"
    body = {"plan": "team", "interval": "month"}
    assert client.post(url, json=body, headers=world.owner.headers).status_code == 409
    send(client, event(world.org_id, price="pri_starter_m", status="past_due"))
    res = client.post(url, json=body, headers=world.owner.headers)
    assert res.status_code == 409 and "payment method" in res.json()["detail"]
    assert paddle.changes == []


def test_the_portal_link_comes_from_paddle_and_needs_a_subscription(
    client: TestClient, world: World, paddle: FakePaddle
) -> None:
    url = f"{API}/orgs/{world.org_id}/billing/portal"
    assert client.post(url, headers=world.owner.headers).status_code == 409
    send(client, event(world.org_id))
    res = client.post(url, headers=world.owner.headers)
    assert res.status_code == 200 and res.json()["url"].startswith("https://customer-portal")


def test_a_paddle_failure_is_a_502_that_reveals_nothing(
    client: TestClient, world: World, paddle: FakePaddle
) -> None:
    paddle.fail = PaddleError("Paddle answered 400: price pri_x is archived", 400)
    res = client.post(
        f"{API}/orgs/{world.org_id}/billing/checkout",
        json={"plan": "team"},
        headers=world.owner.headers,
    )
    assert res.status_code == 502 and "pri_" not in res.json()["detail"]


def test_without_paddle_keys_checkout_is_unavailable(
    client: TestClient, world: World, gh_settings: Settings
) -> None:
    app.dependency_overrides[get_settings] = lambda: gh_settings.model_copy(
        update={"billing_provider": "paddle", **PRICES}
    )
    res = client.post(
        f"{API}/orgs/{world.org_id}/billing/checkout",
        json={"plan": "team"},
        headers=world.owner.headers,
    )
    assert res.status_code == 503


def test_a_plan_without_a_configured_price_cannot_be_bought(
    client: TestClient, world: World, paddle: FakePaddle, billing_settings: Settings
) -> None:
    app.dependency_overrides[get_settings] = lambda: billing_settings.model_copy(
        update={"paddle_price_team_yearly": None}
    )
    res = client.post(
        f"{API}/orgs/{world.org_id}/billing/checkout",
        json={"plan": "team", "interval": "year"},
        headers=world.owner.headers,
    )
    assert res.status_code == 400 and paddle.checkouts == []


# ---------- plan limits ----------


def test_free_allows_three_members_and_team_more(
    client: TestClient, world: World, paddle: FakePaddle, person: Callable[[str], Person]
) -> None:
    assert add(client, world, person("a@example.com")).status_code == 201
    assert add(client, world, person("b@example.com")).status_code == 201
    refused = add(client, world, person("c@example.com"))
    assert refused.status_code == 402 and "3 members" in refused.json()["detail"]
    send(client, event(world.org_id))  # Team: 15 members
    assert add(client, world, person("c@example.com")).status_code == 201


def test_member_limits_do_not_apply_without_billing(
    client: TestClient, world: World, person: Callable[[str], Person]
) -> None:
    for name in "abcdef":
        assert add(client, world, person(f"{name}@example.com")).status_code == 201


def _indexed_repos(factory: sessionmaker[Session], org_id: str, count: int) -> list[uuid.UUID]:
    with factory() as s:
        inst = GithubInstallation(
            org_id=uuid.UUID(org_id),
            installation_id=int(uuid.uuid4().int % 10**9),
            account_id=1,
            account_login="acme",
            account_type="Organization",
        )
        s.add(inst)
        s.flush()
        ids = []
        for n in range(count):
            repo = Repository(
                installation_id=inst.id,
                github_id=n + 1,
                full_name=f"acme/r{n}",
                name=f"r{n}",
                owner_login="acme",
                html_url=f"https://github.com/acme/r{n}",
            )
            s.add(repo)
            s.flush()
            ids.append(repo.id)
        s.commit()
        return ids


def test_free_allows_one_indexed_repository_and_reindexing_it(
    world: World, billing_settings: Settings, session_factory: sessionmaker[Session]
) -> None:
    first, second = _indexed_repos(session_factory, world.org_id, 2)
    org = uuid.UUID(world.org_id)
    with session_factory() as s:
        check_repo_room(s, billing_settings, org, first)
        s.add(RepositoryIndex(repo_id=first, status="ready"))
        s.commit()
    with session_factory() as s:
        check_repo_room(s, billing_settings, org, first)  # indexing it again is always fine
        with pytest.raises(HTTPException) as err:
            check_repo_room(s, billing_settings, org, second)
        assert err.value.status_code == 402 and "1 indexed repository" in str(err.value.detail)


def test_the_daily_request_cap_follows_the_plan(
    world: World,
    billing_settings: Settings,
    db: Session,
    client: TestClient,
    paddle: FakePaddle,
) -> None:
    tight = billing_settings.model_copy(update={"plan_free_daily_requests": 1})
    org = uuid.UUID(world.org_id)
    enforce_org_daily(db, tight, org)
    with pytest.raises(HTTPException) as err:
        enforce_org_daily(db, tight, org)
    assert err.value.status_code == 429
    zero = billing_settings.model_copy(update={"plan_free_daily_requests": 0})
    with pytest.raises(HTTPException):  # a plan with no AI requests allows none, not unlimited
        enforce_org_daily(db, zero, uuid.uuid4())


def test_the_daily_token_budget_follows_the_plan(
    client: TestClient,
    world: World,
    paddle: FakePaddle,
    billing_settings: Settings,
    session_factory: sessionmaker[Session],
) -> None:
    budget = build_token_budget(billing_settings, session_factory)
    assert budget is not None
    ctx = CallContext(feature="unit_test", org_id=uuid.UUID(world.org_id))
    with pytest.raises(LLMBudgetExhausted):
        budget.reserve(ctx, 100_001)  # Free: 100,000 a day
    send(client, event(world.org_id))  # Team: 1,000,000 a day
    assert budget.reserve(ctx, 100_001) is not None


def test_without_billing_the_single_token_setting_still_applies(
    gh_settings: Settings, session_factory: sessionmaker[Session]
) -> None:
    assert build_token_budget(gh_settings, session_factory) is None
    one = build_token_budget(
        gh_settings.model_copy(update={"ai_org_daily_token_limit": 10}), session_factory
    )
    assert one is not None
    with pytest.raises(LLMBudgetExhausted):
        one.reserve(CallContext(feature="t", org_id=uuid.uuid4()), 11)


def test_the_real_client_sends_the_workspace_id_and_price_to_paddle() -> None:
    sent: list[httpx.Request] = []

    def answer(request: httpx.Request) -> httpx.Response:
        sent.append(request)
        return httpx.Response(201, json={"data": {"id": "txn_01real"}})

    org = uuid.uuid4()
    client = PaddleClient("pdl_sdbx_apikey_test", "sandbox", transport=httpx.MockTransport(answer))
    assert client.create_checkout(price_id="pri_team_y", org_id=org, customer_id=None) == "txn_01real"
    (request,) = sent
    assert str(request.url) == "https://sandbox-api.paddle.com/transactions"
    assert request.headers["authorization"] == "Bearer pdl_sdbx_apikey_test"
    body = json.loads(request.content)
    assert body["custom_data"] == {"org_id": str(org)}
    assert body["items"] == [{"price_id": "pri_team_y", "quantity": 1}]
    assert "customer_id" not in body


def test_a_plan_with_no_tokens_allows_no_ai_not_unlimited(
    world: World, billing_settings: Settings, session_factory: sessionmaker[Session]
) -> None:
    zero = billing_settings.model_copy(update={"plan_free_daily_tokens": 0})
    budget = build_token_budget(zero, session_factory)
    assert budget is not None
    with pytest.raises(LLMBudgetExhausted):
        budget.reserve(CallContext(feature="unit_test", org_id=uuid.UUID(world.org_id)), 1)
