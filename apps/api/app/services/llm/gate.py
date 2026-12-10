"""A cap on how many AI provider calls run at the same time, across every API server and worker.

A provider allows only so many calls at once per key. Without a shared cap, a burst of indexing
jobs and questions all call at once, most get rate limited, and every one of them retries. With
it, calls past the cap wait a short while for a free slot, and give up with `LLMBusy` if none frees.

The slots live in Redis (one sorted set of leases, scored by when each lease expires), so every
process sees the same count. A lease runs out on its own after `lease_seconds`, so a process that
crashes while holding one gives it back within that time. Times come from the Redis server's clock,
so servers whose clocks differ still agree.

If Redis can't be reached the call goes ahead without a slot: the cap smooths load, and losing it
for a moment must not stop AI features working. Celery needs Redis too, so jobs stop anyway.
"""

import logging
import random
import time
import uuid
from collections.abc import Callable, Iterator
from contextlib import AbstractContextManager, contextmanager
from typing import Protocol

import redis

from app.services.llm.errors import LLMBusy

logger = logging.getLogger(__name__)

KEY = "devpilot:ai-call-slots"
POLL_SECONDS = 0.25  # how often a waiting call checks for a free slot

# Drop expired leases, then take a slot if there is room. One script, so it is atomic.
_ACQUIRE = """
local t = redis.call('TIME')
local now = tonumber(t[1]) + tonumber(t[2]) / 1000000
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
if redis.call('ZCARD', KEYS[1]) < tonumber(ARGV[1]) then
  redis.call('ZADD', KEYS[1], now + tonumber(ARGV[2]), ARGV[3])
  redis.call('EXPIRE', KEYS[1], math.ceil(tonumber(ARGV[2])) + 60)
  return 1
end
return 0
"""


class CallGate(Protocol):
    def slot(self) -> AbstractContextManager[None]: ...


class RedisCallGate:
    def __init__(
        self,
        client: redis.Redis,
        *,
        limit: int,
        wait_seconds: float,
        lease_seconds: float,
        key: str = KEY,
        sleep: Callable[[float], None] = time.sleep,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._redis = client
        self._limit = limit
        self._wait = max(0.0, wait_seconds)
        self._lease = max(1.0, lease_seconds)
        self._key = key
        self._sleep = sleep
        self._clock = clock
        self._acquire = client.register_script(_ACQUIRE)

    @contextmanager
    def slot(self) -> Iterator[None]:
        """Hold one slot for the duration of the block. Raises LLMBusy after waiting
        `wait_seconds` without finding one."""
        token = uuid.uuid4().hex
        held = self._take(token)
        try:
            yield
        finally:
            if held:
                self._give_back(token)

    def _take(self, token: str) -> bool:
        """True when a slot was taken, False when Redis failed and the call goes ahead anyway."""
        deadline = self._clock() + self._wait
        while True:
            try:
                if self._acquire(keys=[self._key], args=[self._limit, self._lease, token]) == 1:
                    return True
            except redis.RedisError as exc:
                logger.warning("AI call cap skipped: Redis unavailable (%s)", type(exc).__name__)
                return False
            if self._clock() >= deadline:
                raise LLMBusy(
                    "Every AI call slot is in use", retry_after=min(60.0, self._lease)
                )
            self._sleep(POLL_SECONDS * (0.5 + random.random()))

    def _give_back(self, token: str) -> None:
        try:
            self._redis.zrem(self._key, token)
        except redis.RedisError as exc:  # the lease runs out on its own
            logger.warning("Could not free an AI call slot (%s)", type(exc).__name__)
