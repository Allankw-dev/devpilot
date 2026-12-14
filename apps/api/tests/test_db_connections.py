"""Many requests at once must wait their turn for a database connection, never for each other.

A load test with 100 people froze the API with an idle processor: every request held a connection and
waited for a second one (its rate counter), or held one while all threads were waiting for one.
"""

import asyncio
import time
from pathlib import Path

import httpx
import pytest
from fastapi import Depends, FastAPI
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.api.deps import DbSession
from app.core.config import Settings
from app.db import session as db_session

PEOPLE = 80  # more than the connections and the threads (40) of one process


@pytest.fixture
def own_engine(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """The app's real engine and its real pool, on a small database of its own."""
    settings = Settings(_env_file=None, database_url=f"sqlite:///{(tmp_path / 'pool.db').as_posix()}")
    monkeypatch.setattr(db_session, "get_settings", lambda: settings)
    for name in ("_engine", "_session_factory", "_system_factory"):
        monkeypatch.setattr(db_session, name, None)


def test_a_crowd_gets_through_without_anyone_waiting_for_each_other(own_engine: None) -> None:
    app = FastAPI()

    def signed_in(db: DbSession) -> Session:
        db.execute(text("SELECT 1"))  # from here on this request holds a connection
        with Session(bind=db.get_bind()) as counter:  # like services/limits: a second one, briefly
            counter.execute(text("SELECT 1"))
        return db

    @app.get("/page")
    def page(db: DbSession, _user: Session = Depends(signed_in)) -> dict[str, int]:  # noqa: B008
        time.sleep(0.01)
        return {"answer": db.scalar(text("SELECT 42")) or 0}

    async def crowd() -> list[httpx.Response]:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            return await asyncio.gather(*(client.get("/page") for _ in range(PEOPLE)))

    started = time.perf_counter()
    answers = asyncio.run(crowd())
    assert [a.json() for a in answers] == [{"answer": 42}] * PEOPLE
    assert time.perf_counter() - started < 15  # a freeze lasts at least the pool's 30 seconds


def test_some_connections_are_always_left_for_counters_and_usage_records() -> None:
    assert db_session.POOL_SIZE + db_session.POOL_OVERFLOW - db_session.REQUESTS_AT_ONCE >= 5
