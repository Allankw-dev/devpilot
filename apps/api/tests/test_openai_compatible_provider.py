"""What the Groq and OpenRouter adapter sends, and how it reads replies and refusals."""

import json
from collections.abc import Callable
from typing import Any

import httpx
import pytest

from app.services.llm.base import GenerationRequest, Message, ToolCall, ToolSpec
from app.services.llm.errors import (
    LLMAuthError,
    LLMBadRequest,
    LLMError,
    LLMInvalidOutput,
    LLMRateLimited,
    LLMTimeout,
    LLMUnavailable,
)
from app.services.llm.providers.openai_compatible_provider import OpenAICompatibleProvider

TOOL = ToolSpec(name="read", description="Read a file", parameters={"type": "object"})
HELLO = [Message(role="user", content="hello")]


def provider(handler: Callable[[httpx.Request], httpx.Response]) -> OpenAICompatibleProvider:
    return OpenAICompatibleProvider(
        name="groq",
        api_key="key",
        model="groq-model",
        base_url="https://example.com/v1/",
        client=httpx.Client(transport=httpx.MockTransport(handler)),
    )


def body(message: dict[str, Any] | None = None, **choice: Any) -> dict[str, Any]:
    return {
        "choices": [{"finish_reason": "stop", "message": message or {"content": "ok"}, **choice}]
    }


def sent(request: GenerationRequest) -> dict[str, Any]:
    """The JSON the adapter posts for this request."""
    seen: list[dict[str, Any]] = []

    def handler(req: httpx.Request) -> httpx.Response:
        seen.append(json.loads(req.content))
        return httpx.Response(200, json=body())

    provider(handler).generate(request, timeout=5)
    return seen[0]


def test_a_plain_request_sends_only_what_was_asked_for() -> None:
    assert sent(GenerationRequest(messages=HELLO)) == {
        "model": "groq-model",
        "messages": [{"role": "user", "content": "hello"}],
        "max_tokens": 4096,
    }


def test_the_system_text_comes_first_and_limits_are_passed_on() -> None:
    payload = sent(
        GenerationRequest(messages=HELLO, system="rules", max_output_tokens=50, temperature=0.0)
    )
    assert payload["messages"][0] == {"role": "system", "content": "rules"}
    assert payload["max_tokens"] == 50
    assert payload["temperature"] == 0.0


def test_a_tool_conversation_is_sent_back_in_order() -> None:
    call = ToolCall(id="c1", name="read", arguments={"path": "a.py"})
    payload = sent(
        GenerationRequest(
            messages=[
                *HELLO,
                Message(role="assistant", content="", tool_calls=(call,)),
                Message(role="tool", content="text", tool_call_id="c1", tool_name="read"),
            ]
        )
    )
    function = {"name": "read", "arguments": '{"path": "a.py"}'}
    assert payload["messages"][1:] == [
        {
            "role": "assistant",
            "content": "",
            "tool_calls": [{"id": "c1", "type": "function", "function": function}],
        },
        {"role": "tool", "tool_call_id": "c1", "content": "text"},
    ]


def test_the_providers_own_form_of_a_turn_is_echoed_untouched() -> None:
    own = {"tool_calls": [{"id": "c1", "signature": "keep me"}]}
    turn = Message(
        role="assistant",
        content="hm",
        tool_calls=(ToolCall(id="other", name="x", arguments={}),),
        provider_data=own,
    )
    payload = sent(GenerationRequest(messages=[*HELLO, turn]))
    assert payload["messages"][1] == {"role": "assistant", "content": "hm", **own}


def test_tools_are_offered_unless_they_are_switched_off() -> None:
    payload = sent(GenerationRequest(messages=HELLO, tools=[TOOL], tool_choice="required"))
    assert payload["tool_choice"] == "required"
    assert payload["tools"] == [
        {
            "type": "function",
            "function": {
                "name": "read",
                "description": "Read a file",
                "parameters": {"type": "object"},
            },
        }
    ]
    off = sent(GenerationRequest(messages=HELLO, tools=[TOOL], tool_choice="none"))
    assert "tools" not in off and "tool_choice" not in off


def test_a_json_schema_is_asked_for_strictly_and_replaces_tools() -> None:
    schema = {"type": "object"}
    payload = sent(GenerationRequest(messages=HELLO, tools=[TOOL], response_schema=schema))
    assert payload["response_format"]["json_schema"]["schema"] == schema
    assert payload["response_format"]["json_schema"]["strict"] is True
    assert "tools" not in payload


def test_tool_calls_are_read_and_kept_for_the_next_turn() -> None:
    raw = [
        {"id": "c1", "function": {"name": "read", "arguments": '{"path": "a.py"}'}},
        {"id": "c2", "function": {"name": "list", "arguments": {"dir": "x"}}},
        {"id": "c3", "function": {"name": "noargs", "arguments": ""}},
    ]
    reply = body({"content": None, "tool_calls": raw}, finish_reason="stop")
    result = provider(lambda _: httpx.Response(200, json=reply)).generate(
        GenerationRequest(messages=HELLO), timeout=5
    )
    assert result.tool_calls == (
        ToolCall(id="c1", name="read", arguments={"path": "a.py"}),
        ToolCall(id="c2", name="list", arguments={"dir": "x"}),
        ToolCall(id="c3", name="noargs", arguments={}),
    )
    assert result.finish_reason == "tool_calls"
    assert result.text == ""
    assert result.model == "groq-model"  # the reply named none
    assert result.usage.total == 0
    assert result.assistant_message.tool_calls == result.tool_calls
    assert result.assistant_message.provider_data == {"tool_calls": raw}


@pytest.mark.parametrize(
    ("reason", "expected"),
    [("stop", "stop"), ("end_turn", "stop"), ("length", "length"), ("odd", "other"), (None, "other")],
)
def test_finish_reasons(reason: str | None, expected: str) -> None:
    reply = body(finish_reason=reason)
    result = provider(lambda _: httpx.Response(200, json=reply)).generate(
        GenerationRequest(messages=HELLO), timeout=5
    )
    assert result.finish_reason == expected


@pytest.mark.parametrize(
    ("status", "error"),
    [
        (400, LLMBadRequest),
        (401, LLMAuthError),
        (403, LLMAuthError),
        (408, LLMTimeout),
        (429, LLMRateLimited),
        (500, LLMUnavailable),
        (504, LLMTimeout),
    ],
)
def test_refusals_become_our_errors_without_the_providers_text(
    status: int, error: type[LLMError]
) -> None:
    with pytest.raises(error) as caught:
        provider(lambda _: httpx.Response(status, text="private detail")).generate(
            GenerationRequest(messages=HELLO), timeout=5
        )
    assert type(caught.value) is error
    assert "private detail" not in str(caught.value)


@pytest.mark.parametrize(("header", "expected"), [("7", 7.0), ("soon", None), (None, None)])
def test_the_wait_after_a_rate_limit_is_read_when_it_is_a_number(
    header: str | None, expected: float | None
) -> None:
    headers = {"retry-after": header} if header else {}
    with pytest.raises(LLMRateLimited) as caught:
        provider(lambda _: httpx.Response(429, headers=headers)).generate(
            GenerationRequest(messages=HELLO), timeout=5
        )
    assert caught.value.retry_after == expected


@pytest.mark.parametrize(
    ("failure", "error"),
    [(httpx.ReadTimeout("slow"), LLMTimeout), (httpx.ConnectError("down"), LLMUnavailable)],
)
def test_network_problems_become_our_errors(failure: Exception, error: type[LLMError]) -> None:
    def handler(_: httpx.Request) -> httpx.Response:
        raise failure

    with pytest.raises(error):
        provider(handler).generate(GenerationRequest(messages=HELLO), timeout=5)


@pytest.mark.parametrize("text", ["not json", "{}", '{"choices": []}', '{"choices": [{}]}', "[]"])
def test_a_reply_in_another_shape_is_reported_as_invalid(text: str) -> None:
    with pytest.raises(LLMInvalidOutput):
        provider(lambda _: httpx.Response(200, text=text)).generate(
            GenerationRequest(messages=HELLO), timeout=5
        )


def test_tool_arguments_that_are_not_json_are_refused() -> None:
    reply = body({"tool_calls": [{"id": "c", "function": {"name": "read", "arguments": "{"}}]})
    with pytest.raises(LLMBadRequest):
        provider(lambda _: httpx.Response(200, json=reply)).generate(
            GenerationRequest(messages=HELLO), timeout=5
        )
