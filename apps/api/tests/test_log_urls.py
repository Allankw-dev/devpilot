import logging

import httpx
import pytest

from app.core.logging import configure_logging, hide_url_queries
from app.jobs import celery_app

SIGNED = "https://logs.example.test/run/job-logs.txt?sig=very-secret&se=2026-12-31"


@pytest.fixture(autouse=True)
def as_before() -> object:
    """Logging belongs to the whole process: put back what a test changed."""
    root = logging.getLogger()
    clients = [logging.getLogger(name) for name in ("httpx", "httpx2")]
    handlers, level = root.handlers, root.level
    filters = [list(c.filters) for c in clients]
    for client in clients:
        client.filters = []
    yield
    root.handlers, root.level = handlers, level
    for client, kept in zip(clients, filters, strict=True):
        client.filters = kept


def fetch(url: str) -> None:
    transport = httpx.MockTransport(lambda _: httpx.Response(200))
    with httpx.Client(transport=transport) as client:
        client.get(url)


def test_a_signed_link_is_logged_without_its_signature(caplog: pytest.LogCaptureFixture) -> None:
    hide_url_queries()
    with caplog.at_level(logging.INFO):
        fetch(SIGNED)

    assert "very-secret" not in caplog.text
    # The rest is what tells a refused key from an outage, so it stays.
    assert 'GET https://logs.example.test/run/job-logs.txt "HTTP/1.1 200 OK"' in caplog.text


def test_an_address_without_a_query_is_logged_as_it_is(caplog: pytest.LogCaptureFixture) -> None:
    hide_url_queries()
    with caplog.at_level(logging.INFO):
        fetch("https://api.example.test/v1/chat")
    assert "https://api.example.test/v1/chat" in caplog.text


def test_the_api_hides_them(capsys: pytest.CaptureFixture[str]) -> None:
    configure_logging("INFO")
    fetch(SIGNED)
    out = capsys.readouterr().out
    assert "job-logs.txt" in out
    assert "very-secret" not in out


def test_the_worker_hides_them_before_its_first_job(caplog: pytest.LogCaptureFixture) -> None:
    from celery.signals import celeryd_init

    receivers = [ref() for _, ref in celeryd_init.receivers]
    assert celery_app.keep_links_out_of_logs in receivers

    celery_app.keep_links_out_of_logs()
    with caplog.at_level(logging.INFO):
        fetch(SIGNED)
    assert "very-secret" not in caplog.text


def test_setting_it_up_twice_adds_one_filter() -> None:
    hide_url_queries()
    hide_url_queries()
    assert len(logging.getLogger("httpx").filters) == 1
    assert len(logging.getLogger("httpx2").filters) == 1
