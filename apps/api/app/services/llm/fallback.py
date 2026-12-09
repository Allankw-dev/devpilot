"""Provider fallback for generation calls.

The primary provider is tried first; on a rate limit, a spent quota or another retryable error the
next one is tried. Embeddings never fall back: vectors from different models can't be mixed in one
index. See docs/AI.md, "Fallback providers".
"""

import dataclasses
from collections.abc import Sequence

from app.services.llm.base import (
    EmbeddingResult,
    EmbeddingTask,
    GenerationRequest,
    GenerationResult,
    LLMProvider,
)
from app.services.llm.errors import RETRYABLE, LLMNotSupported, LLMQuotaExhausted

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
            return dataclasses.replace(result, provider=result.provider or provider.name)
        assert last_error is not None  # there is always at least the primary
        raise last_error

    def embed(
        self, texts: Sequence[str], *, task: EmbeddingTask, timeout: float
    ) -> EmbeddingResult:
        raise LLMNotSupported("Generation fallback provider cannot create embeddings")
