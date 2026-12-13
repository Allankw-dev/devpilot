"""Builds the configured LLMService from settings."""

import uuid
from collections.abc import Sequence
from functools import lru_cache

from pydantic import SecretStr
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings, get_settings
from app.db.session import get_session_factory
from app.services.llm.base import LLMProvider
from app.services.llm.budget import TokenBudget
from app.services.llm.errors import LLMNotConfigured
from app.services.llm.gate import CallGate, RedisCallGate
from app.services.llm.service import LLMService
from app.services.llm.usage import DbUsageRecorder


def _openai_compatible(name: str, settings: Settings) -> LLMProvider | None:
    """Groq or OpenRouter, when its key and model are set. Both speak the OpenAI chat API."""
    key: SecretStr | None = getattr(settings, f"{name}_api_key")
    model: str | None = getattr(settings, f"{name}_model")
    if not (key and model):
        return None
    from app.services.llm.providers.openai_compatible_provider import OpenAICompatibleProvider

    return OpenAICompatibleProvider(
        name=name,
        api_key=key.get_secret_value(),
        model=model,
        base_url=getattr(settings, f"{name}_base_url"),
    )


FALLBACK_ORDER = ("groq", "openrouter")


def build_provider(name: str, settings: Settings) -> LLMProvider | None:
    """One provider for answers, or None while its key or model is missing."""
    # Imported here so only the SDKs that are used get loaded.
    if name == "anthropic":
        if not (settings.anthropic_api_key and settings.anthropic_model):
            return None
        from app.services.llm.providers.anthropic_provider import AnthropicProvider

        return AnthropicProvider(
            api_key=settings.anthropic_api_key.get_secret_value(), model=settings.anthropic_model
        )
    if name == "gemini":
        if not (settings.gemini_api_key and settings.gemini_model):
            return None
        from app.services.llm.providers.gemini_provider import GeminiProvider

        return GeminiProvider(
            api_key=settings.gemini_api_key.get_secret_value(),
            model=settings.gemini_model,
            embedding_model=settings.gemini_embedding_model,
            embedding_dimensions=settings.embedding_dimensions,
        )
    return _openai_compatible(name, settings)


def server_fallbacks(settings: Settings) -> list[str]:
    """Providers that stand in for the server's main one: those whose key and model are set."""
    return [
        name
        for name in FALLBACK_ORDER
        if name != settings.llm_provider
        and getattr(settings, f"{name}_api_key")
        and getattr(settings, f"{name}_model")
    ]


def build_generation_provider(
    settings: Settings, fallback_order: Sequence[str] = FALLBACK_ORDER
) -> LLMProvider:
    missing = settings.llm_missing_settings()
    if missing:
        raise LLMNotConfigured(missing)
    primary = build_provider(settings.llm_provider, settings)
    assert primary is not None  # llm_missing_settings() checked its key and model

    fallbacks = [
        provider
        for name in fallback_order
        if name != settings.llm_provider and (provider := build_provider(name, settings))
    ]
    if not fallbacks:
        return primary
    from app.services.llm.fallback import FallbackProvider

    return FallbackProvider(primary, fallbacks)


def build_embedding_provider(settings: Settings) -> LLMProvider | None:
    """None when embeddings aren't configured. Generation can still work without them."""
    if settings.embedding_missing_settings():
        return None
    from app.services.llm.providers.gemini_provider import GeminiProvider

    assert settings.gemini_api_key and settings.gemini_embedding_model
    return GeminiProvider(
        api_key=settings.gemini_api_key.get_secret_value(),
        model=settings.gemini_embedding_model,  # this instance is only used for embed()
        embedding_model=settings.gemini_embedding_model,
        embedding_dimensions=settings.embedding_dimensions,
    )


def build_call_gate(settings: Settings) -> CallGate | None:
    """The shared cap on simultaneous AI calls, or None when AI_MAX_CONCURRENT_CALLS is 0."""
    if settings.ai_max_concurrent_calls <= 0:
        return None
    import redis

    client = redis.Redis.from_url(
        settings.redis_url, socket_connect_timeout=2, socket_timeout=5
    )
    return RedisCallGate(
        client,
        limit=settings.ai_max_concurrent_calls,
        wait_seconds=settings.ai_call_wait_seconds,
        # Longer than one call can take, so a lease only runs out when its holder has died.
        lease_seconds=settings.llm_timeout_seconds + 30,
    )


def build_token_budget(
    settings: Settings, factory: sessionmaker[Session]
) -> TokenBudget | None:
    """Each workspace's plan's daily tokens when billing is on; otherwise one budget for all
    (AI_ORG_DAILY_TOKEN_LIMIT), or none when that is 0."""
    if settings.billing_provider == "paddle":
        from app.services.billing.plans import current_plan, limits_for

        def plan_tokens(org_id: uuid.UUID) -> int:
            # A system-mode session: the plan is read for an explicit organization id.
            with factory() as db:
                return limits_for(settings, current_plan(db, org_id)).daily_tokens

        return TokenBudget(factory, plan_tokens)
    budget = settings.ai_org_daily_token_limit
    return TokenBudget(factory, budget) if budget > 0 else None


def build_llm_service(
    settings: Settings,
    session_factory: sessionmaker[Session] | None = None,
    *,
    fallback_order: Sequence[str] = FALLBACK_ORDER,
) -> LLMService:
    factory = session_factory or get_session_factory()
    return LLMService(
        build_generation_provider(settings, fallback_order),
        embedding=build_embedding_provider(settings),
        recorder=DbUsageRecorder(factory),
        timeout_seconds=settings.llm_timeout_seconds,
        max_attempts=settings.llm_max_attempts,
        max_output_tokens=settings.llm_max_output_tokens,
        budget=build_token_budget(settings, factory),
        gate=build_call_gate(settings),
    )


@lru_cache
def get_llm_service() -> LLMService:
    """Raises LLMNotConfigured until the provider's settings are filled in."""
    return build_llm_service(get_settings())
