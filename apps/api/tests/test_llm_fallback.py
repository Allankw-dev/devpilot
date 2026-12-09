import dataclasses

import httpx
import pytest
from pydantic import SecretStr

from app.core.config import Settings
from app.services.llm.base import GenerationRequest, Message
from app.services.llm.errors import LLMRateLimited
from app.services.llm.factory import build_generation_provider
from app.services.llm.fallback import FallbackProvider
from app.services.llm.providers.openai_compatible_provider import OpenAICompatibleProvider
from app.services.llm.service import LLMService
from app.services.llm.usage import CallContext
from tests.llm_helpers import FakeProvider, ListRecorder, reply


def request() -> GenerationRequest:
    return GenerationRequest(messages=[Message(role="user", content="hello")])


def test_fallback_moves_to_groq_after_primary_rate_limit() -> None:
    primary = FakeProvider([LLMRateLimited("limit")])
    primary.name = "gemini"
    primary.model = "gemini-model"
    groq = FakeProvider([reply("from groq")])
    groq.name = "groq"
    groq.model = "groq-model"

    provider = FallbackProvider(primary, [groq])
    result = provider.generate(request(), timeout=10)

    assert result.text == "from groq"
    assert result.provider == "groq"
    # One FallbackProvider serves every request at once, so it must not change its own name.
    assert (provider.name, provider.model) == ("gemini", "gemini-model")


def test_non_retryable_primary_error_does_not_use_fallback() -> None:
    primary = FakeProvider([ValueError("bad request")])
    primary.name = "gemini"
    primary.model = "gemini-model"
    groq = FakeProvider([reply("must not run")])
    groq.name = "groq"
    groq.model = "groq-model"

    provider = FallbackProvider(primary, [groq])
    try:
        provider.generate(request(), timeout=10)
    except ValueError:
        pass
    else:
        raise AssertionError("primary ValueError should be propagated")

    assert groq.requests == []


def test_openai_compatible_provider_parses_generation() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path == "/openai/v1/chat/completions"
        return httpx.Response(
            200,
            json={
                "model": "groq-result-model",
                "choices": [
                    {
                        "finish_reason": "stop",
                        "message": {"role": "assistant", "content": "hello"},
                    }
                ],
                "usage": {"prompt_tokens": 4, "completion_tokens": 2},
            },
        )

    client = httpx.Client(transport=httpx.MockTransport(handler))
    provider = OpenAICompatibleProvider(
        name="groq",
        api_key="key",
        model="groq-model",
        base_url="https://example.com/openai/v1",
        client=client,
    )
    result = provider.generate(request(), timeout=10)

    assert result.text == "hello"
    assert result.model == "groq-result-model"
    assert result.usage.input_tokens == 4
    assert result.usage.output_tokens == 2


def named(name: str, script: list[object]) -> FakeProvider:
    provider = FakeProvider(script)  # type: ignore[arg-type]
    provider.name = name
    provider.model = f"{name}-model"
    return provider


def test_usage_is_recorded_against_the_provider_that_answered() -> None:
    groq_reply = dataclasses.replace(reply("from groq"), model="groq-served-model")
    fallback = FallbackProvider(
        named("gemini", [LLMRateLimited("limit")]), [named("groq", [groq_reply])]
    )
    recorder = ListRecorder()
    service = LLMService(fallback, recorder=recorder, max_attempts=1)

    service.generate(request(), CallContext(feature="ask"))

    [entry] = recorder.entries
    assert (entry.provider, entry.model) == ("groq", "groq-served-model")


def test_a_failed_call_after_an_earlier_fallback_is_not_blamed_on_the_fallback() -> None:
    """The old code left `name` at whichever provider answered last, so later calls inherited it."""
    fallback = FallbackProvider(
        named("gemini", [LLMRateLimited("1"), LLMRateLimited("2")]),
        [named("groq", [reply("from groq"), LLMRateLimited("3")])],
    )
    recorder = ListRecorder()
    service = LLMService(fallback, recorder=recorder, max_attempts=1)

    service.generate(request(), CallContext(feature="ask"))
    with pytest.raises(LLMRateLimited):
        service.generate(request(), CallContext(feature="ask"))

    assert [(e.provider, e.status) for e in recorder.entries] == [
        ("groq", "ok"),
        ("gemini", "error"),
    ]


def test_providers_are_deduplicated_once_not_on_every_call() -> None:
    same = named("groq", [])
    fallback = FallbackProvider(same, [named("groq", []), named("openrouter", [])])
    assert [p.name for p in fallback.providers] == ["groq", "openrouter"]


def ai_settings(**overrides: object) -> Settings:
    values: dict[str, object] = {
        "llm_provider": "gemini",
        "gemini_api_key": SecretStr("g"),
        "gemini_model": "gemini-model",
        "groq_api_key": SecretStr("q"),
        "groq_model": "groq-model",
        "openrouter_api_key": SecretStr("o"),
        "openrouter_model": "openrouter-model",
    }
    values.update(overrides)
    return Settings(_env_file=None, **values)  # type: ignore[arg-type]


def test_fallback_base_urls_come_from_settings() -> None:
    provider = build_generation_provider(
        ai_settings(
            groq_base_url="https://groq.example.test/v1/",
            openrouter_base_url="https://openrouter.example.test/api/v1",
        )
    )
    assert isinstance(provider, FallbackProvider)
    urls = {p.name: p._base_url for p in provider.fallbacks}  # type: ignore[attr-defined]
    assert urls == {
        "groq": "https://groq.example.test/v1",
        "openrouter": "https://openrouter.example.test/api/v1",
    }


def test_groq_as_the_primary_uses_the_configured_url_too() -> None:
    provider = build_generation_provider(
        ai_settings(llm_provider="groq", groq_base_url="https://groq.example.test/v1",
                    openrouter_api_key=None, openrouter_model=None)
    )
    assert provider.name == "groq"
    assert provider._base_url == "https://groq.example.test/v1"  # type: ignore[attr-defined]


def test_the_default_urls_are_the_providers_public_endpoints() -> None:
    s = ai_settings()
    assert s.groq_base_url == "https://api.groq.com/openai/v1"
    assert s.openrouter_base_url == "https://openrouter.ai/api/v1"
