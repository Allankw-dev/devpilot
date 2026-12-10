"""An organization's daily AI token budget, and the cap on simultaneous AI provider calls."""

import os
import time
import uuid
from collections.abc import Iterator, Sequence
from contextlib import contextmanager

import pytest
import redis
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.api.llm_http import llm_http_error
from app.core.config import Settings
from app.db.models import RateCounter
from app.services.indexing.pipeline import IndexFailed, TransientIndexError
from app.services.indexing.pipeline import classify as classify_index
from app.services.llm import CallContext, Usage
from app.services.llm.base import EmbeddingResult, EmbeddingTask
from app.services.llm.budget import TokenBudget, estimate_embedding, estimate_generation
from app.services.llm.errors import (
    LLMAuthError,
    LLMBudgetExhausted,
    LLMBusy,
    LLMQuotaExhausted,
    LLMUnavailable,
)
from app.services.llm.factory import build_llm_service
from app.services.llm.gate import RedisCallGate
from app.services.llm.service import LLMService
from tests.llm_helpers import FakeProvider, ListRecorder, reply, user_request

ORG = uuid.uuid4()
CTX = CallContext(feature="unit_test", org_id=ORG)
KEY = f"org:{ORG}:ai-tokens"


def used_today(factory: sessionmaker[Session], key: str = KEY) -> int:
    with factory() as s:
        return sum(s.scalars(select(RateCounter.count).where(RateCounter.key == key)))


class FakeGate:
    """Counts slots and records what happened inside and outside them."""

    def __init__(self, busy: bool = False) -> None:
        self.busy = busy
        self.events: list[str] = []
        self.held = 0

    @contextmanager
    def slot(self) -> Iterator[None]:
        if self.busy:
            raise LLMBusy("Every AI call slot is in use", retry_after=60)
        self.held += 1
        self.events.append("take")
        try:
            yield
        finally:
            self.held -= 1
            self.events.append("give back")


class SilentEmbedder(FakeProvider):
    """Reports no token counts, like Gemini's embedding API."""

    def embed(
        self, texts: Sequence[str], *, task: EmbeddingTask, timeout: float
    ) -> EmbeddingResult:
        return EmbeddingResult([[1.0, 0.0, 0.0] for _ in texts], Usage(), "emb")


def make_service(
    provider: FakeProvider,
    *,
    budget: TokenBudget | None = None,
    gate: FakeGate | None = None,
    embedding: FakeProvider | None = None,
    sleeps: list[float] | None = None,
) -> tuple[LLMService, ListRecorder]:
    recorder = ListRecorder()
    sleep_log = sleeps if sleeps is not None else []

    def sleep(seconds: float) -> None:
        sleep_log.append(seconds)
        if gate is not None:
            gate.events.append(f"sleep, {gate.held} slots held")

    service = LLMService(
        provider,
        embedding=embedding,
        recorder=recorder,
        max_attempts=3,
        max_output_tokens=100,
        sleep=sleep,
        jitter=lambda: 0.0,
        budget=budget,
        gate=gate,
    )
    return service, recorder


# ---------- the token budget on its own ----------


def test_no_budget_counts_nothing(session_factory: sessionmaker[Session]) -> None:
    assert TokenBudget(session_factory, 0).reserve(CTX, 500) is None
    assert used_today(session_factory) == 0


def test_calls_for_no_organization_are_not_counted(session_factory: sessionmaker[Session]) -> None:
    budget = TokenBudget(session_factory, 1000)
    assert budget.reserve(CallContext(feature="admin_test"), 500) is None


def test_reservations_stop_at_the_budget(session_factory: sessionmaker[Session]) -> None:
    budget = TokenBudget(session_factory, 1000)
    budget.reserve(CTX, 600)
    with pytest.raises(LLMBudgetExhausted) as err:
        budget.reserve(CTX, 500)
    assert err.value.code == "budget_exhausted"
    assert isinstance(err.value, LLMQuotaExhausted)  # every caller already gives up on these
    assert err.value.retry_after and 0 < err.value.retry_after <= 86_400
    assert "midnight UTC" in err.value.user_message()
    assert used_today(session_factory) == 600  # a refusal reserves nothing
    budget.reserve(CTX, 400)  # what is left can still be used
    assert used_today(session_factory) == 1000


def test_a_call_bigger_than_the_whole_budget_is_refused(
    session_factory: sessionmaker[Session],
) -> None:
    with pytest.raises(LLMBudgetExhausted):
        TokenBudget(session_factory, 100).reserve(CTX, 101)
    assert used_today(session_factory) == 0


def test_organizations_have_separate_budgets(session_factory: sessionmaker[Session]) -> None:
    budget = TokenBudget(session_factory, 100)
    budget.reserve(CTX, 100)
    other = uuid.uuid4()
    budget.reserve(CallContext(feature="unit_test", org_id=other), 100)
    assert used_today(session_factory, f"org:{other}:ai-tokens") == 100


def test_settling_corrects_the_reservation_to_what_was_used(
    session_factory: sessionmaker[Session],
) -> None:
    budget = TokenBudget(session_factory, 1000)
    down = budget.reserve(CTX, 300)
    budget.settle(down, 40)
    assert used_today(session_factory) == 40
    up = budget.reserve(CTX, 100)
    budget.settle(up, 250)  # a call may cost more than estimated: count what it cost
    assert used_today(session_factory) == 290


def test_a_provider_that_reports_no_tokens_keeps_the_estimate(
    session_factory: sessionmaker[Session],
) -> None:
    budget = TokenBudget(session_factory, 1000)
    budget.settle(budget.reserve(CTX, 300), 0)
    assert used_today(session_factory) == 300


def test_a_failed_call_gives_its_reservation_back(session_factory: sessionmaker[Session]) -> None:
    budget = TokenBudget(session_factory, 1000)
    budget.reserve(CTX, 200)
    budget.release(budget.reserve(CTX, 300))
    assert used_today(session_factory) == 200


def test_estimates_count_input_characters_and_the_output_limit() -> None:
    request = user_request("x" * 400, system="y" * 40)
    assert estimate_generation(request, 100) == 110 + 100
    assert estimate_embedding(["abcd", "efgh"]) == 2
    assert estimate_embedding([""]) == 1


# ---------- the budget inside LLMService ----------


def test_a_generation_is_charged_what_the_provider_reported(
    session_factory: sessionmaker[Session],
) -> None:
    service, _ = make_service(
        FakeProvider([reply(tokens=(12, 7))]), budget=TokenBudget(session_factory, 10_000)
    )
    service.generate(user_request(), CTX)
    assert used_today(session_factory) == 19


def test_embeddings_without_token_counts_are_charged_the_estimate(
    session_factory: sessionmaker[Session],
) -> None:
    service, _ = make_service(
        FakeProvider(),
        embedding=SilentEmbedder(),
        budget=TokenBudget(session_factory, 10_000),
    )
    service.embed(["a" * 40, "b" * 40], "document", CTX)
    assert used_today(session_factory) == 20


def test_a_failed_call_is_not_charged(session_factory: sessionmaker[Session]) -> None:
    service, _ = make_service(
        FakeProvider([LLMAuthError("no")]), budget=TokenBudget(session_factory, 10_000)
    )
    with pytest.raises(LLMAuthError):
        service.generate(user_request(), CTX)
    assert used_today(session_factory) == 0


def test_a_spent_budget_stops_the_call_before_the_provider(
    session_factory: sessionmaker[Session],
) -> None:
    provider = FakeProvider([reply()])
    service, recorder = make_service(provider, budget=TokenBudget(session_factory, 50))
    with pytest.raises(LLMBudgetExhausted):
        service.generate(user_request(), CTX)  # estimate: 1 + 100 output tokens > 50
    assert provider.requests == []
    (entry,) = recorder.entries
    assert (entry.status, entry.error_code) == ("error", "budget_exhausted")


# ---------- the call cap inside LLMService ----------


def test_each_provider_call_holds_a_slot_and_waits_between_retries_without_one() -> None:
    gate = FakeGate()
    service, _ = make_service(FakeProvider([LLMUnavailable("boom"), reply("ok")]), gate=gate)
    assert service.generate(user_request(), CTX).text == "ok"
    assert gate.events == ["take", "give back", "sleep, 0 slots held", "take", "give back"]


def test_embedding_batches_hold_a_slot_each() -> None:
    gate = FakeGate()
    service, _ = make_service(FakeProvider(), embedding=FakeProvider(), gate=gate)
    service.embed(["a"] * 65, "document", CTX)  # two batches of at most 64
    assert gate.events == ["take", "give back", "take", "give back"]


def test_a_busy_cap_is_not_retried_inside_the_call() -> None:
    provider = FakeProvider([reply()])
    sleeps: list[float] = []
    service, recorder = make_service(provider, gate=FakeGate(busy=True), sleeps=sleeps)
    with pytest.raises(LLMBusy):
        service.generate(user_request(), CTX)
    assert provider.requests == [] and sleeps == []  # it already waited for a slot
    assert recorder.entries[0].error_code == "busy"


def test_a_busy_cap_gives_the_token_reservation_back(
    session_factory: sessionmaker[Session],
) -> None:
    service, _ = make_service(
        FakeProvider([reply()]),
        budget=TokenBudget(session_factory, 10_000),
        gate=FakeGate(busy=True),
    )
    with pytest.raises(LLMBusy):
        service.generate(user_request(), CTX)
    assert used_today(session_factory) == 0


# ---------- what people see ----------


def test_a_busy_cap_is_a_503_with_retry_after() -> None:
    exc = llm_http_error(LLMBusy("Every AI call slot is in use", retry_after=30))
    assert exc.status_code == 503
    assert exc.headers == {"Retry-After": "30"}
    assert "a lot of AI work" in exc.detail


def test_a_spent_budget_is_a_429_that_says_when_it_resets() -> None:
    exc = llm_http_error(LLMBudgetExhausted("used up", retry_after=3600))
    assert exc.status_code == 429
    assert "token budget" in exc.detail and "midnight UTC" in exc.detail
    assert exc.headers == {"Retry-After": "3600"}


def test_jobs_wait_out_a_busy_cap_and_give_up_on_a_spent_budget() -> None:
    assert isinstance(classify_index(LLMBusy("busy")), TransientIndexError)
    failed = classify_index(LLMBudgetExhausted("used up", retry_after=60))
    assert isinstance(failed, IndexFailed) and "token budget" in str(failed)


# ---------- settings ----------


def test_both_controls_are_off_unless_configured(session_factory: sessionmaker[Session]) -> None:
    base = {"llm_provider": "gemini", "gemini_api_key": "k", "gemini_model": "m"}
    off = build_llm_service(Settings(_env_file=None, **base), session_factory)  # type: ignore[arg-type]
    assert off.budget is None and off.gate is None
    on_settings = Settings(
        _env_file=None,
        **base,  # type: ignore[arg-type]
        ai_org_daily_token_limit=5000,
        ai_max_concurrent_calls=4,
    )
    on = build_llm_service(on_settings, session_factory)
    assert isinstance(on.budget, TokenBudget) and isinstance(on.gate, RedisCallGate)


def test_negative_limits_are_rejected() -> None:
    with pytest.raises(ValueError):
        Settings(_env_file=None, ai_org_daily_token_limit=-1)
    with pytest.raises(ValueError):
        Settings(_env_file=None, ai_max_concurrent_calls=-1)


# ---------- the Redis call cap ----------


def test_an_unreachable_redis_lets_calls_through() -> None:
    client = redis.Redis(host="127.0.0.1", port=1, socket_connect_timeout=0.2, socket_timeout=0.2)
    gate = RedisCallGate(client, limit=1, wait_seconds=0.0, lease_seconds=5)
    with gate.slot():
        pass  # no exception: the cap is skipped, the call goes ahead


REDIS_URL = os.environ.get("TEST_REDIS_URL")
needs_redis = pytest.mark.skipif(not REDIS_URL, reason="set TEST_REDIS_URL to a scratch Redis")


@pytest.fixture
def real_redis() -> Iterator[tuple[redis.Redis, str]]:
    assert REDIS_URL
    client = redis.Redis.from_url(REDIS_URL)
    key = f"devpilot-test:ai-call-slots:{uuid.uuid4().hex}"
    yield client, key
    client.delete(key)


@needs_redis
def test_the_cap_holds_across_callers_and_frees_slots(
    real_redis: tuple[redis.Redis, str],
) -> None:
    client, key = real_redis

    def gate() -> RedisCallGate:  # a separate object per "process"
        return RedisCallGate(client, limit=2, wait_seconds=0.0, lease_seconds=30, key=key)

    with gate().slot(), gate().slot():
        assert client.zcard(key) == 2
        with pytest.raises(LLMBusy):
            with gate().slot():
                pass
    assert client.zcard(key) == 0
    with gate().slot():
        assert client.zcard(key) == 1


@needs_redis
def test_a_waiting_call_gets_a_slot_once_one_frees(real_redis: tuple[redis.Redis, str]) -> None:
    client, key = real_redis
    holder = RedisCallGate(client, limit=1, wait_seconds=0.0, lease_seconds=30, key=key)
    ctx = holder.slot()
    ctx.__enter__()

    def free_it(_: float) -> None:  # the "sleep" between polls: meanwhile the holder finishes
        ctx.__exit__(None, None, None)

    waiter = RedisCallGate(
        client, limit=1, wait_seconds=10, lease_seconds=30, key=key, sleep=free_it
    )
    with waiter.slot():
        assert client.zcard(key) == 1


@needs_redis
def test_a_crashed_holders_slot_expires(real_redis: tuple[redis.Redis, str]) -> None:
    client, key = real_redis
    crashed = RedisCallGate(client, limit=1, wait_seconds=0.0, lease_seconds=1, key=key)
    crashed.slot().__enter__()  # never exits, like a killed worker
    time.sleep(1.2)
    with RedisCallGate(client, limit=1, wait_seconds=0.0, lease_seconds=30, key=key).slot():
        assert client.zcard(key) == 1
