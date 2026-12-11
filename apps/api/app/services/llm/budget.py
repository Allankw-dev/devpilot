"""An organization's daily budget of AI tokens (AI_ORG_DAILY_TOKEN_LIMIT; 0 = no budget).

Request caps count requests, but one request can cost a hundred tokens or a million (indexing a
large repository embeds every file). This caps what an organization's AI work costs per UTC day.

Each provider call RESERVES its estimated tokens before it runs, with one atomic statement (see
`services/limits.try_consume`), so parallel jobs can't all see room and overshoot together. After
the call the reservation is corrected to what the provider reported. A provider that reports no
tokens (Gemini embeddings) keeps the estimate. A call that fails gives its reservation back.

The estimate is about four characters per token for the input, plus the most output the call may
produce, so it is usually above the real cost and is corrected down afterwards.
"""

import logging
import math
import uuid
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime

from sqlalchemy.orm import Session, sessionmaker

from app.services.limits import DAY, adjust, retry_after, try_consume
from app.services.llm.base import GenerationRequest
from app.services.llm.errors import LLMBudgetExhausted
from app.services.llm.usage import CallContext

logger = logging.getLogger(__name__)

CHARS_PER_TOKEN = 4


@dataclass(frozen=True)
class Reservation:
    key: str
    amount: int
    at: datetime  # the moment of reserving: corrections go to the same day's counter


def estimate_generation(request: GenerationRequest, max_output_tokens: int) -> int:
    chars = len(request.system or "") + sum(len(m.content) for m in request.messages)
    return math.ceil(chars / CHARS_PER_TOKEN) + max(0, max_output_tokens)


def estimate_embedding(texts: Sequence[str]) -> int:
    return max(1, math.ceil(sum(len(t) for t in texts) / CHARS_PER_TOKEN))


class TokenBudget:
    def __init__(
        self, factory: sessionmaker[Session], daily_limit: int | Callable[[uuid.UUID], int]
    ) -> None:
        """`daily_limit`: one budget for every organization (0 = none), or a function giving each
        its own (its plan's, when billing is on; 0 = no AI that day)."""
        self._factory = factory
        self._limit = daily_limit

    def _limit_for(self, org_id: uuid.UUID) -> int | None:
        """None: no budget. A plan's 0 means no AI at all; the single setting's 0 means off."""
        if callable(self._limit):
            return max(0, self._limit(org_id))
        return self._limit if self._limit > 0 else None

    def reserve(self, ctx: CallContext, estimate: int) -> Reservation | None:
        """Reserve `estimate` tokens of the organization's day, or raise LLMBudgetExhausted.
        None when there is nothing to count against (no budget set, or no organization)."""
        if ctx.org_id is None:
            return None
        limit = self._limit_for(ctx.org_id)
        if limit is None:
            return None
        at = datetime.now(UTC)
        key = _key(ctx.org_id)
        with self._factory() as db:
            taken = try_consume(db.get_bind(), key, limit, DAY, amount=estimate, now=at)
        if not taken:
            raise LLMBudgetExhausted(
                "The organization's daily AI token budget is used up", retry_after(DAY, at)
            )
        return Reservation(key, estimate, at)

    def settle(self, reservation: Reservation | None, used: int) -> None:
        """Correct a reservation to the tokens the provider reported (0 = it reported none)."""
        if reservation is None or used <= 0:
            return
        self._adjust(reservation, used - reservation.amount)

    def release(self, reservation: Reservation | None) -> None:
        """The call failed: give the reserved tokens back."""
        if reservation is not None:
            self._adjust(reservation, -reservation.amount)

    def _adjust(self, reservation: Reservation, delta: int) -> None:
        if delta == 0:
            return
        try:
            with self._factory() as db:
                adjust(db.get_bind(), reservation.key, delta, DAY, now=reservation.at)
        except Exception:  # a correction lost: the day's count is off by one call's estimate
            logger.exception("Could not correct an AI token reservation")


def _key(org_id: uuid.UUID) -> str:
    return f"org:{org_id}:ai-tokens"
