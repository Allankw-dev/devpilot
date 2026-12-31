"""Provider fallback for generation calls.

The primary provider is tried first; on a rate limit, a spent quota or another retryable error the
next one is tried. A stand-in that can't help (a refused key, say) is skipped: it never turns the
primary's temporary error into a final one. Embeddings never fall back: vectors from different
models can't be mixed in one index. See docs/AI.md, "Fallback providers".
"""

import dataclasses
import logging
from collections.abc import Sequence

from app.services.llm.base import (
    EmbeddingResult,
    EmbeddingTask,
    GenerationRequest,
    GenerationResult,
    LLMProvider,
)
from app.services.llm.errors import RETRYABLE, LLMError, LLMNotSupported, LLMQuotaExhausted

logger = logging.getLogger(__name__)

_FALL_THROUGH: tuple[type[Exception], ...] = (LLMQuotaExhausted, *RETRYABLE)


class FallbackProvider(LLMProvider):
    """One instance serves every request at once, so nothing here changes after __init__: which
    provider answered is reported on the result (`GenerationResult.provider`), never stored."""

    def __init__(self, primary: LLMProvider, fallbacks: Sequence[LLMProvider]) -> None:
        providers: list[LLMProvider] = []
        for candidate in (primary, *fallbacks):
            if all((candidate.name, candidate.model) != (p.name, p.model) for p in providers):
                providers.append(candidate)
        self.providers: tuple[LLMProvider, ...] = tuple(providers)
        self.primary = primary
        self.fallbacks = self.providers[1:]
        self.name = primary.name  # what usage is recorded against when every provider fails
        self.model = primary.model

    def generate(self, request: GenerationRequest, *, timeout: float) -> GenerationResult:
        last_error: Exception | None = None
        for provider in self.providers:
            try:
                result = provider.generate(request, timeout=timeout)
            except _FALL_THROUGH as exc:
                last_error = exc
                continue
            except LLMError as exc:
                if provider is self.primary:
                    raise
                logger.warning("AI stand-in %s could not answer (%s)", provider.name, exc.code)
                continue
            return dataclasses.replace(result, provider=result.provider or provider.name)
        assert last_error is not None  # the primary's, at least: its other errors are raised above
        raise last_error

    def embed(
        self, texts: Sequence[str], *, task: EmbeddingTask, timeout: float
    ) -> EmbeddingResult:
        raise LLMNotSupported("Generation fallback provider cannot create embeddings")
