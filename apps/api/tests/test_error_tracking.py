"""What leaves for Sentry (docs/ERROR_TRACKING.md). Events go over real HTTP to a stand-in server,
so these tests see exactly the bytes Sentry would get."""

import gzip
import json
import logging
import threading
import time
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any

import pytest
import sentry_sdk
from fastapi import APIRouter, FastAPI, Request
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import create_engine, text

from app.core.config import Settings
from app.core.error_tracking import start_error_tracking
from app.core.middleware import RequestContextMiddleware
from app.jobs.celery_app import celery_app

SECRET = "ghs_SuperSecretToken1234567890"
EMAIL = "someone@example.com"


class FakeSentry:
    def __init__(self) -> None:
        self.bodies: list[str] = []
        self.status = 200
        self.delay = 0.0
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:
                body = self.rfile.read(int(self.headers["Content-Length"]))
                if self.headers.get("Content-Encoding") == "gzip":
                    body = gzip.decompress(body)
                outer.bodies.append(body.decode())
                time.sleep(outer.delay)
                self.send_response(outer.status)
                self.end_headers()
                self.wfile.write(b"{}")

            def log_message(self, *args: object) -> None:
                pass

        self.server = HTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.dsn = f"http://publickey@127.0.0.1:{self.server.server_port}/42"

    def items(self) -> list[tuple[str, dict[str, Any]]]:
        """Every (type, payload) received, whatever its type."""
        sentry_sdk.flush(timeout=5)
        found = []
        for body in self.bodies:
            lines = body.strip().split("\n")
            for header, payload in zip(lines[1::2], lines[2::2], strict=True):
                found.append((json.loads(header)["type"], json.loads(payload)))
        return found

    def events(self) -> list[dict[str, Any]]:
        return [payload for kind, payload in self.items() if kind == "event"]

    def only_event(self) -> dict[str, Any]:
        events = self.events()
        assert len(events) == 1
        return events[0]


@pytest.fixture
def sentry() -> Iterator[FakeSentry]:
    fake = FakeSentry()
    yield fake
    sentry_sdk.get_client().close(timeout=1)
    sentry_sdk.get_global_scope().set_client(None)
    fake.server.shutdown()
    fake.server.server_close()


def settings(dsn: str | None, **more: Any) -> Settings:
    return Settings(_env_file=None, sentry_dsn=SecretStr(dsn) if dsn is not None else None, **more)


@pytest.fixture
def on(sentry: FakeSentry) -> FakeSentry:
    assert start_error_tracking(settings(sentry.dsn, environment="staging"), "api")
    return sentry


def raise_and_log(exc: Exception, message: str = "It crashed", *args: object) -> None:
    try:
        raise exc
    except Exception:
        logging.getLogger("app.test").exception(message, *args)


def crashing_app() -> TestClient:
    app = FastAPI()
    app.add_middleware(RequestContextMiddleware)
    router = APIRouter(prefix="/orgs/{org_id}")

    @router.post("/things")
    async def things(org_id: str, request: Request) -> None:
        body = await request.json()
        raise RuntimeError(f"could not use {body['token']} of {EMAIL}")

    everything = APIRouter()  # nested and mounted under a prefix, as app.main does it
    everything.include_router(router)
    app.include_router(everything, prefix="/api/v1")

    return TestClient(app, raise_server_exceptions=False)


@pytest.mark.parametrize("dsn", [None, "", "  "])
def test_without_a_dsn_nothing_is_switched_on(dsn: str | None) -> None:
    assert start_error_tracking(settings(dsn), "api") is False
    assert not sentry_sdk.get_client().is_active()


@pytest.mark.parametrize("dsn", [f"not-a-dsn-{SECRET}", f"https://{SECRET}@host:port/42"])
def test_a_broken_dsn_leaves_tracking_off_instead_of_crashing(
    caplog: pytest.LogCaptureFixture, dsn: str
) -> None:
    assert start_error_tracking(settings(dsn), "worker") is False
    assert "SENTRY_DSN" in caplog.text
    assert SECRET not in caplog.text


def test_a_crashing_request_is_reported_once_with_its_route_and_request_id(on: FakeSentry) -> None:
    response = crashing_app().post("/api/v1/orgs/org-8841/things?code=q9", json={"token": SECRET})
    assert response.status_code == 500

    event = on.only_event()
    assert event["tags"] == {"service": "api", "request_id": response.headers["X-Request-ID"]}
    assert event["transaction"] == "POST /api/v1/orgs/{org_id}/things"
    assert event["environment"] == "staging"
    assert event["release"].startswith("devpilot@")
    (error,) = event["exception"]["values"]
    assert error["type"] == "RuntimeError"
    frame = error["stacktrace"]["frames"][-1]
    assert frame["function"] == "things"
    assert frame["lineno"] > 0


def test_nothing_from_the_request_or_the_message_is_sent(on: FakeSentry) -> None:
    client = crashing_app()
    client.cookies.set("session", "cookie-value-1")
    client.post(
        "/api/v1/orgs/org-8841/things?code=query-value-1",
        json={"token": SECRET, "prompt": "body-value-1"},
        headers={"Authorization": "Bearer header-value-1"},
    )
    on.only_event()
    sent = "".join(on.bodies)
    for private in (SECRET, EMAIL, "org-8841", "cookie-value-1", "query-value-1", "body-value-1"):
        assert private not in sent
    assert "header-value-1" not in sent


def test_only_known_fields_are_sent(on: FakeSentry) -> None:
    sentry_sdk.set_user({"email": EMAIL})
    sentry_sdk.set_tag("org", "org-8841")
    sentry_sdk.set_context("prompt", {"text": SECRET})
    sentry_sdk.add_breadcrumb(message=SECRET)
    logging.getLogger("app.test").info("an ordinary line about %s", EMAIL)
    raise_and_log(ValueError(SECRET))
    event = on.only_event()
    sentry_sdk.get_isolation_scope().clear()

    assert set(event) <= {
        "event_id", "timestamp", "platform", "level", "logger", "environment", "release", "sdk",
        "tags", "transaction", "exception", "logentry",
    }  # fmt: skip
    for error in event["exception"]["values"]:
        assert set(error) <= {"type", "module", "value", "mechanism", "stacktrace"}
        for frame in error["stacktrace"]["frames"]:
            assert set(frame) <= {"filename", "module", "function", "lineno", "in_app"}
    assert SECRET not in "".join(on.bodies)
    assert EMAIL not in "".join(on.bodies)


def test_a_database_error_does_not_send_the_values_in_the_query(on: FakeSentry) -> None:
    try:
        with create_engine("sqlite://").connect() as conn:
            conn.execute(text("SELECT * FROM missing WHERE email = :email"), {"email": EMAIL})
    except Exception:
        logging.getLogger("app.test").exception("Query failed")
    event = on.only_event()
    assert "OperationalError" in {e["type"] for e in event["exception"]["values"]}
    assert EMAIL not in "".join(on.bodies)


def a_mistake(code: str) -> Exception:
    """The error Python itself raises for `code`."""
    try:
        exec(code, {})
    except Exception as exc:
        return exc
    raise AssertionError("no error")


@pytest.mark.parametrize(
    "code",
    [
        "None.plan",
        "import json; json.nothing",
        "plan = None; plan['x']",
        "for _ in None: pass",
        "plan = None; plan()",
        "1 + 'a'",
        "missing",
        "(lambda a: a)()",
        "[][3]",
        "1 / 0",
        "import nothing.here",
    ],
)
def test_messages_python_writes_about_code_are_kept(on: FakeSentry, code: str) -> None:
    exc = a_mistake(code)
    raise_and_log(exc)
    assert on.only_event()["exception"]["values"][-1]["value"] == str(exc)


@pytest.mark.parametrize(
    "exc",
    [
        ValueError(SECRET),
        KeyError(EMAIL),
        # The right kind of error, but a library or a value wrote the message.
        TypeError(f"cannot use {EMAIL} here"),
        a_mistake("(lambda a: a)(**{'acme payroll': 1})"),
        AttributeError(f"'NoneType' object has no attribute 'x'\n{SECRET}"),
        IndexError("acme payroll"),
    ],
)
def test_other_messages_point_to_the_log(on: FakeSentry, exc: Exception) -> None:
    raise_and_log(exc)
    (error,) = on.only_event()["exception"]["values"]
    assert error["value"] == "(message kept out of Sentry; see the server log)"
    assert SECRET not in "".join(on.bodies) and EMAIL not in "".join(on.bodies)


def test_our_log_text_is_sent_without_its_values_and_other_libraries_text_not_at_all(
    on: FakeSentry,
) -> None:
    logging.getLogger("app.jobs").error("Indexing crashed for repository %s", "repo-7731")
    logging.getLogger("some.library").error(f"failed with {SECRET}")
    ours, theirs = on.events()
    assert ours["logentry"] == {"message": "Indexing crashed for repository %s"}
    assert "logentry" not in theirs
    assert theirs["logger"] == "some.library"
    assert "repo-7731" not in "".join(on.bodies)
    assert SECRET not in "".join(on.bodies)


def test_warnings_are_not_reported(on: FakeSentry) -> None:
    logging.getLogger("app.test").warning("a provider was slow")
    assert on.events() == []


def test_only_error_events_are_sent_never_logs_traces_or_sessions(on: FakeSentry) -> None:
    crashing_app().post("/api/v1/orgs/o/things", json={"token": "x"})
    assert {kind for kind, _ in on.items()} == {"event"}


def test_the_same_exception_logged_twice_is_one_report(on: FakeSentry) -> None:
    exc = RuntimeError("once")
    raise_and_log(exc)
    raise_and_log(exc)
    on.only_event()


def test_a_crashing_job_is_reported_without_its_arguments(sentry: FakeSentry) -> None:
    @celery_app.task(name="tests.crash")
    def crash(repo: str) -> None:
        raise RuntimeError(f"no access to {repo}")

    assert start_error_tracking(settings(sentry.dsn), "worker")
    try:
        crash.apply(args=("repo-7731",))
    finally:
        celery_app.tasks.pop("tests.crash")
    event = sentry.only_event()
    assert event["tags"] == {"service": "worker"}
    assert event["exception"]["values"][-1]["type"] == "RuntimeError"
    assert "repo-7731" not in "".join(sentry.bodies)


def test_the_worker_switches_tracking_on_when_it_starts(
    sentry: FakeSentry, monkeypatch: pytest.MonkeyPatch
) -> None:
    from celery.signals import celeryd_init

    monkeypatch.setattr("app.jobs.celery_app.get_settings", lambda: settings(sentry.dsn))
    assert not sentry_sdk.get_client().is_active()  # importing the app (the API does) is not enough
    celeryd_init.send(sender="worker@test", instance=None, conf=None, options={})
    raise_and_log(RuntimeError("x"))
    assert sentry.only_event()["tags"] == {"service": "worker"}


def test_a_sentry_outage_changes_nothing_for_the_caller(on: FakeSentry) -> None:
    on.server.shutdown()
    on.server.server_close()
    response = crashing_app().post("/api/v1/orgs/o/things", json={"token": "x"})
    assert response.status_code == 500
    assert response.json()["request_id"] == response.headers["X-Request-ID"]


def test_calls_to_other_services_carry_no_sentry_headers(on: FakeSentry) -> None:
    import httpx

    seen: list[httpx.Request] = []

    def answer(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200)

    httpx.Client(transport=httpx.MockTransport(answer)).get("https://api.github.com/user")
    assert not {"sentry-trace", "baggage", "traceparent"} & set(seen[0].headers)


@pytest.mark.parametrize(
    ("dsn", "problem"),
    [
        ("https://key@o1.ingest.de.sentry.io/42", False),
        ("", False),
        ("https://o1.ingest.de.sentry.io/42", True),
        ("paste-it-here", True),
        ("https://key@o1.ingest.de.sentry.io:abc/42", True),
        ("https://key@[o1.ingest.de.sentry.io/42", True),
        ("http://key@sentry.internal/42", True),
    ],
)
def test_production_refuses_a_dsn_that_cannot_work(dsn: str, problem: bool) -> None:
    problems = settings(dsn, environment="production").unsafe_settings()
    assert any("SENTRY_DSN" in p for p in problems) is problem
    assert not dsn or all(dsn not in p for p in problems)


def run_test_error(monkeypatch: pytest.MonkeyPatch, dsn: str | None) -> int:
    from app import send_test_error

    monkeypatch.setattr(send_test_error, "get_settings", lambda: settings(dsn))
    return send_test_error.main()


def test_the_check_command_sends_one_error_through_the_filter(
    sentry: FakeSentry, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    assert run_test_error(monkeypatch, sentry.dsn) == 0
    (error,) = sentry.only_event()["exception"]["values"]
    assert error["type"] == "ErrorTrackingTest"
    assert "Sentry accepted" in capsys.readouterr().out


def test_the_check_command_waits_for_an_answer_but_not_forever(
    sentry: FakeSentry, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    sentry.delay = 0.6  # Sentry is a real network away
    assert run_test_error(monkeypatch, sentry.dsn) == 0
    monkeypatch.setattr("app.send_test_error.TIMEOUT_SECONDS", 0.3)
    assert run_test_error(monkeypatch, sentry.dsn) == 1
    assert "no answer" in capsys.readouterr().out


@pytest.mark.parametrize("status", [403, 429])
def test_the_check_command_says_when_sentry_refuses(
    sentry: FakeSentry,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    status: int,
) -> None:
    sentry.status = status
    assert run_test_error(monkeypatch, sentry.dsn) == 1
    out = capsys.readouterr().out
    assert "accepted" not in out
    assert "publickey" not in out  # the DSN stays private


@pytest.mark.parametrize("dsn", [None, "not-a-dsn"])
def test_the_check_command_needs_a_dsn(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str], dsn: str | None
) -> None:
    assert run_test_error(monkeypatch, dsn) == 1
    assert "SENTRY_DSN" in capsys.readouterr().out
