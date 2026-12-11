"""Security hardening: every route is guarded, request bodies have a size limit, every signed-in
request is rate limited, form fields refuse control characters, and the API refuses to start in
production with settings that are only fit for a laptop."""

import logging
import re
import subprocess
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI, Request
from fastapi.dependencies.models import Dependant
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import exc as sa_exc
from sqlalchemy import text

from app.api.deps import get_current_user, get_org_context
from app.core.config import Settings, get_settings
from app.core.middleware import BodySizeLimitMiddleware
from app.core.roles import Role, at_least
from app.db.session import connect_args, make_engine
from app.main import UnsafeSettingsError, app, create_app
from app.services import limits
from app.services.indexing.secretscan import contains_secret
from tests.conftest import Person, World

API = "/api/v1"

# ---------- every route is guarded ----------

# The only routes anyone may call without signing in. Health probes reveal no data; the webhook
# checks GitHub's signature over the raw body before reading anything, and the Paddle one checks
# Paddle's.
PUBLIC = {
    f"{API}/health",
    f"{API}/health/live",
    f"{API}/health/ready",
    f"{API}/webhooks/github",
    f"{API}/webhooks/paddle",
}

# Changes inside a workspace that any member, viewers included, may make, and why.
ANY_MEMBER_WRITES = {
    ("DELETE", "/conversations/{conversation_id}"): "only ever the caller's own conversation",
    ("DELETE", "/members/{user_id}"): "leaving needs no role; removing others is checked inside",
}


def _routes(routes: list[Any], prefix: str = "") -> Iterator[tuple[str, APIRoute]]:
    for r in routes:
        if isinstance(r, APIRoute):
            yield prefix + r.path, r
        elif hasattr(r, "original_router"):  # FastAPI keeps included routers nested
            context = getattr(r, "include_context", None)
            yield from _routes(r.original_router.routes, prefix + (getattr(context, "prefix", "") or ""))


def _calls(d: Dependant) -> Iterator[Callable[..., Any]]:
    for sub in d.dependencies:
        if sub.call is not None:
            yield sub.call
        yield from _calls(sub)


def _required_role(d: Dependant) -> Role | None:
    for call in _calls(d):
        for cell in getattr(call, "__closure__", None) or ():
            if isinstance(cell.cell_contents, Role):
                return cell.cell_contents
    return None


ALL_ROUTES = list(_routes(app.routes))


def test_the_route_list_is_complete() -> None:
    assert len(ALL_ROUTES) > 50  # a FastAPI upgrade that hides routes must not empty this test


@pytest.mark.parametrize(("path", "route"), ALL_ROUTES, ids=[p for p, _ in ALL_ROUTES])
def test_every_route_needs_a_signed_in_user_unless_public(path: str, route: APIRoute) -> None:
    calls = set(_calls(route.dependant))
    if path in PUBLIC:
        assert get_current_user not in calls
        return
    assert get_current_user in calls, f"{path} can be called without signing in"
    if "{org_id}" in path:
        assert get_org_context in calls, f"{path} doesn't check workspace membership"


@pytest.mark.parametrize(("path", "route"), ALL_ROUTES, ids=[p for p, _ in ALL_ROUTES])
def test_changes_inside_a_workspace_need_at_least_the_member_role(
    path: str, route: APIRoute
) -> None:
    methods = route.methods or set()
    if "{org_id}" not in path or methods <= {"GET", "HEAD"}:
        return
    local = path.split("/orgs/{org_id}", 1)[1]
    role = _required_role(route.dependant)
    allowed = any((m, local) in ANY_MEMBER_WRITES for m in methods)
    assert allowed or (role is not None and at_least(role, Role.member)), (
        f"{sorted(methods)} {path} lets a viewer change things"
    )


# ---------- request body size ----------


def small_app(limit: int = 100) -> TestClient:
    inner = FastAPI()

    @inner.post("/echo")
    async def echo(request: Request) -> dict[str, int]:
        return {"received": len(await request.body())}

    @inner.post("/hook")
    async def hook(request: Request) -> dict[str, int]:
        return {"received": len(await request.body())}

    inner.add_middleware(BodySizeLimitMiddleware, max_bytes=limit, path_limits={"/hook": 1000})
    return TestClient(inner)


def test_a_body_within_the_limit_reaches_the_route_intact() -> None:
    res = small_app().post("/echo", content=b"x" * 100)
    assert res.status_code == 200 and res.json() == {"received": 100}


def test_a_declared_body_over_the_limit_is_refused_before_reading() -> None:
    res = small_app().post("/echo", content=b"x" * 101)
    assert res.status_code == 413
    assert res.json() == {"detail": "Request body is too large"}


def test_a_chunked_body_over_the_limit_is_refused_too() -> None:
    def chunks() -> Iterator[bytes]:  # no Content-Length: sent chunked
        yield b"x" * 60
        yield b"x" * 60

    res = small_app().post("/echo", content=chunks())
    assert res.status_code == 413


def test_a_chunked_body_within_the_limit_arrives_whole() -> None:
    def chunks() -> Iterator[bytes]:
        yield b"x" * 40
        yield b"y" * 40

    res = small_app().post("/echo", content=chunks())
    assert res.status_code == 200 and res.json() == {"received": 80}


def test_a_path_can_have_a_larger_limit() -> None:
    client = small_app()
    assert client.post("/hook", content=b"x" * 900).status_code == 200
    assert client.post("/hook", content=b"x" * 1001).status_code == 413


def test_a_malformed_content_length_is_a_bad_request() -> None:
    res = small_app().post("/echo", content=b"x", headers={"Content-Length": "lots"})
    assert res.status_code == 400


def test_the_real_api_refuses_a_huge_body_with_its_usual_headers(world: World) -> None:
    client = TestClient(app)
    res = client.post(
        f"{API}/orgs",
        content=b"x" * (get_settings().max_request_body_bytes + 1),
        headers={**world.owner.headers, "Content-Type": "application/json"},
    )
    assert res.status_code == 413
    assert res.headers["X-Request-ID"]
    assert res.headers["X-Content-Type-Options"] == "nosniff"


def test_the_github_webhook_accepts_github_sized_payloads(client: TestClient) -> None:
    body = b"{" + b" " * 2_000_000 + b"}"  # 2 MB: over the normal limit, under GitHub's 25 MB
    res = client.post(
        f"{API}/webhooks/github",
        content=body,
        headers={"X-GitHub-Event": "ping", "X-Hub-Signature-256": "sha256=00"},
    )
    assert res.status_code != 413  # it got past the size check; the signature check refuses it


# ---------- a rate limit on every signed-in request ----------


@pytest.fixture
def one_window(monkeypatch: pytest.MonkeyPatch) -> None:
    """Keep every request in the same rate window, so a test can't straddle a minute boundary."""
    monkeypatch.setattr(limits, "_bucket", lambda now, window_seconds: 1)


def limited(gh_settings: Settings, **limits_: int) -> None:
    app.dependency_overrides[get_settings] = lambda: gh_settings.model_copy(update=limits_)


def test_changes_are_limited_per_person_per_minute(
    client: TestClient,
    person: Callable[[str], Person],
    gh_settings: Settings,
    one_window: None,
) -> None:
    limited(gh_settings, api_write_rate_limit_per_minute=2)
    ann, bob = person("ann@example.com"), person("bob@example.com")

    for name in ("One", "Two"):
        assert client.post(f"{API}/orgs", json={"name": name}, headers=ann.headers).status_code == 201
    refused = client.post(f"{API}/orgs", json={"name": "Three"}, headers=ann.headers)
    assert refused.status_code == 429
    assert 1 <= int(refused.headers["Retry-After"]) <= 60
    assert refused.json()["detail"] == "Too many requests. Wait a minute and try again."

    # Someone else has their own budget, and reads are counted apart from changes.
    assert client.post(f"{API}/orgs", json={"name": "Bob's"}, headers=bob.headers).status_code == 201
    assert client.get(f"{API}/me", headers=ann.headers).status_code == 200


def test_reads_have_their_own_budget(
    client: TestClient, person: Callable[[str], Person], gh_settings: Settings, one_window: None
) -> None:
    limited(gh_settings, api_read_rate_limit_per_minute=3)
    ann = person("ann@example.com")  # that sign-in check was read 1
    assert [client.get(f"{API}/me", headers=ann.headers).status_code for _ in range(3)] == [
        200,
        200,
        429,
    ]


def test_a_limit_of_zero_turns_it_off(
    client: TestClient, person: Callable[[str], Person], gh_settings: Settings, one_window: None
) -> None:
    limited(gh_settings, api_write_rate_limit_per_minute=0)
    ann = person("ann@example.com")
    for i in range(4):
        res = client.post(f"{API}/orgs", json={"name": f"Org {i}"}, headers=ann.headers)
        assert res.status_code == 201


def test_a_bad_token_uses_nobodys_budget(
    client: TestClient, person: Callable[[str], Person], gh_settings: Settings, one_window: None
) -> None:
    limited(gh_settings, api_read_rate_limit_per_minute=2)
    for _ in range(5):
        assert client.get(f"{API}/me", headers={"Authorization": "Bearer nope"}).status_code == 401
    ann = person("ann@example.com")
    assert client.get(f"{API}/me", headers=ann.headers).status_code == 200


def test_retry_after_counts_down_to_the_end_of_the_window() -> None:
    from datetime import UTC, datetime

    assert limits.retry_after(60, datetime(2026, 1, 1, 12, 0, 10, tzinfo=UTC)) == 50
    assert limits.retry_after(60, datetime(2026, 1, 1, 12, 0, 0, tzinfo=UTC)) == 60


# ---------- form fields ----------


def test_names_refuse_control_and_text_direction_characters(
    client: TestClient, world: World
) -> None:
    for name in ("Acme‮Ltd", "Acme\nLtd", "Acme\x00"):
        res = client.post(f"{API}/orgs", json={"name": name}, headers=world.owner.headers)
        assert res.status_code == 422, name
    ok = client.post(f"{API}/orgs", json={"name": "Café Ünïcode"}, headers=world.owner.headers)
    assert ok.status_code == 201


def test_query_filters_refuse_control_characters_instead_of_crashing(
    client: TestClient, world: World
) -> None:
    for path in ("issues", "pull-requests", "ci-runs"):
        res = client.get(
            f"{API}/orgs/{world.org_id}/{path}", params={"q": "a\x00b"}, headers=world.owner.headers
        )
        assert res.status_code == 422, path


def test_questions_keep_line_breaks_but_refuse_control_characters() -> None:
    from pydantic import ValidationError

    from app.schemas import AskRequest

    assert AskRequest(question="first line\nsecond\tline").question.count("\n") == 1
    with pytest.raises(ValidationError):
        AskRequest(question="why\x00 is this")


# ---------- headers ----------


def test_api_responses_cannot_be_embedded_by_other_sites(client: TestClient) -> None:
    res = client.get(f"{API}/health/live")
    assert res.headers["Cross-Origin-Resource-Policy"] == "same-origin"


# ---------- settings that are unsafe in production ----------


def production(**overrides: Any) -> Settings:
    good: dict[str, Any] = {
        "environment": "production",
        "cors_origins": ["https://devpilot.example.com"],
        "supabase_url": "https://project.supabase.co",
        "database_url": "postgresql+psycopg://devpilot:a-long-test-only-value@db/devpilot",
        "database_role": "devpilot_app",
    }
    return Settings(_env_file=None, **{**good, **overrides})


def test_a_well_configured_production_api_has_no_unsafe_settings() -> None:
    assert production().unsafe_settings() == []


@pytest.mark.parametrize(
    ("overrides", "setting"),
    [
        ({"cors_origins": ["http://localhost:3009"]}, "CORS_ORIGINS"),
        ({"cors_origins": ["*"]}, "CORS_ORIGINS"),
        ({"log_level": "debug"}, "LOG_LEVEL"),
        ({"supabase_url": None}, "SUPABASE_URL"),
        ({"supabase_url": "http://project.supabase.co"}, "SUPABASE_URL"),
        ({"database_role": None}, "DATABASE_ROLE"),
        ({"database_url": "postgresql+psycopg://devpilot:devpilot@db/devpilot"}, "DATABASE_URL"),
        ({"database_url": "postgresql+psycopg://devpilot@db/devpilot"}, "DATABASE_URL"),
        ({"github_webhook_secret": SecretStr("short-value")}, "GITHUB_WEBHOOK_SECRET"),
        ({"db_statement_timeout_seconds": 0}, "DB_STATEMENT_TIMEOUT_SECONDS"),
        ({"smtp_host": "smtp.resend.com", "smtp_security": "none"}, "SMTP_SECURITY"),
        ({"web_app_url": "http://devpilot.example.com"}, "WEB_APP_URL"),
    ],
)
def test_each_unsafe_production_setting_is_named(overrides: dict[str, Any], setting: str) -> None:
    problems = production(**overrides).unsafe_settings()
    assert len(problems) == 1 and problems[0].startswith(setting)


def test_problems_never_repeat_a_secret_value() -> None:
    problems = production(
        database_url="postgresql+psycopg://devpilot:devpilot@db/devpilot",
        github_webhook_secret=SecretStr("short-value"),
    ).unsafe_settings()
    assert problems and not any("short-value" in p or ":devpilot@" in p for p in problems)


def test_outside_production_only_a_wildcard_origin_is_flagged() -> None:
    dev = Settings(_env_file=None, cors_origins=["*"], database_role=None, log_level="DEBUG")
    assert [p.split(" ")[0] for p in dev.unsafe_settings()] == ["CORS_ORIGINS"]


@pytest.fixture
def keep_logging() -> Iterator[None]:
    root = logging.getLogger()
    saved = list(root.handlers), root.level  # create_app reconfigures logging
    yield
    root.handlers, root.level = saved
    get_settings.cache_clear()


def test_the_api_refuses_to_start_in_production_with_unsafe_settings(
    monkeypatch: pytest.MonkeyPatch, keep_logging: None
) -> None:
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("CORS_ORIGINS", "http://localhost:3009")
    get_settings.cache_clear()
    with pytest.raises(UnsafeSettingsError, match="CORS_ORIGINS"):
        create_app()


def test_outside_production_unsafe_settings_only_warn(
    monkeypatch: pytest.MonkeyPatch, keep_logging: None
) -> None:
    monkeypatch.setenv("ENVIRONMENT", "development")
    monkeypatch.setenv("CORS_ORIGINS", "*")
    get_settings.cache_clear()
    assert isinstance(create_app(), FastAPI)


# ---------- database ----------


def test_postgres_connections_get_a_statement_timeout() -> None:
    pg = Settings(_env_file=None, database_url="postgresql+psycopg://u:p@h/d")
    assert connect_args(pg) == {
        "connect_timeout": 5,
        "options": "-c statement_timeout=60000",
    }
    off = pg.model_copy(update={"db_statement_timeout_seconds": 0})
    assert "options" not in connect_args(off)
    assert connect_args(Settings(_env_file=None, database_url="sqlite://")) == {}


def test_database_errors_do_not_carry_the_values_sent() -> None:
    """A failed statement's message reaches logs and error reports. It names the statement but
    not its values, which can be tokens, prompts or repository code."""
    engine = make_engine(Settings(_env_file=None, database_url="sqlite://"))
    value = "ghs_" + "s3cr3tvalue" * 4
    with engine.connect() as conn, pytest.raises(sa_exc.DBAPIError) as caught:
        conn.execute(text("SELECT * FROM no_such_table WHERE token = :token"), {"token": value})
    assert value not in str(caught.value)
    assert "hidden due to hide_parameters" in str(caught.value)


# ---------- no credentials in the repository ----------

REPO_ROOT = Path(__file__).resolve().parents[3]
# Tests and the scanner itself hold deliberately fake credentials; lockfiles hold only hashes.
NOT_SCANNED = re.compile(
    r"(^|/)tests?/|secretscan\.py$|\.test\.tsx?$|package-lock\.json$|uv\.lock$|requirements[^/]*\.lock$"
)


def test_no_tracked_file_holds_a_credential() -> None:
    try:
        listed = subprocess.run(
            ["git", "-C", str(REPO_ROOT), "ls-files", "-z"], capture_output=True, check=True
        ).stdout
    except (OSError, subprocess.CalledProcessError):
        pytest.skip("not a git checkout")
    found = []
    for name in filter(None, listed.decode().split("\0")):
        if NOT_SCANNED.search(name):
            continue
        try:
            data = (REPO_ROOT / name).read_bytes()
        except OSError:
            continue
        if b"\0" in data:  # binary
            continue
        for number, line in enumerate(data.decode("utf-8", "ignore").splitlines(), 1):
            if contains_secret(line):
                found.append(f"{name}:{number}")  # the place, never the line itself
    assert not found, f"credential-looking lines: {found}"
