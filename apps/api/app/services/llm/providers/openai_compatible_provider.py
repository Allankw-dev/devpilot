"""OpenAI-compatible provider adapter for Groq and OpenRouter."""

import json
from collections.abc import Sequence
from typing import Any

import httpx

from app.services.llm.base import (
    EmbeddingResult,
    EmbeddingTask,
    FinishReason,
    GenerationRequest,
    GenerationResult,
    LLMProvider,
    Message,
    ToolCall,
    Usage,
)
from app.services.llm.errors import (
    LLMAuthError,
    LLMBadRequest,
    LLMInvalidOutput,
    LLMNotSupported,
    LLMRateLimited,
    LLMTimeout,
    LLMUnavailable,
)

_FINISH: dict[str, FinishReason] = {"stop": "stop", "end_turn": "stop", "length": "length"}


def _payload(model: str, request: GenerationRequest) -> dict[str, Any]:
    messages = [_wire_message(m) for m in request.messages]
    if request.system:
        messages.insert(0, {"role": "system", "content": request.system})
    payload: dict[str, Any] = {
        "model": model,
        "messages": messages,
        "max_tokens": request.max_output_tokens or 4096,
    }
    if request.temperature is not None:
        payload["temperature"] = request.temperature
    if request.response_schema is not None:
        payload["response_format"] = {
            "type": "json_schema",
            "json_schema": {
                "name": "devpilot_result",
                "schema": request.response_schema,
                "strict": True,
            },
        }
    elif request.tools and request.tool_choice != "none":
        payload["tools"] = [
            {
                "type": "function",
                "function": {
                    "name": tool.name,
                    "description": tool.description,
                    "parameters": tool.parameters,
                },
            }
            for tool in request.tools
        ]
        payload["tool_choice"] = request.tool_choice
    return payload


def _wire_message(message: Message) -> dict[str, Any]:
    if message.role == "tool":
        return {
            "role": "tool",
            "tool_call_id": message.tool_call_id,
            "content": message.content,
        }
    if message.role == "user":
        return {"role": "user", "content": message.content}
    item: dict[str, Any] = {"role": "assistant", "content": message.content}
    if isinstance(message.provider_data, dict) and message.provider_data:
        item.update(message.provider_data)  # the provider's own form of this turn, untouched
    elif message.tool_calls:
        item["tool_calls"] = [
            {
                "id": call.id,
                "type": "function",
                "function": {"name": call.name, "arguments": json.dumps(call.arguments)},
            }
            for call in message.tool_calls
        ]
    return item


def _retry_after(response: httpx.Response) -> float | None:
    """Seconds to wait, when the provider says so as a number."""
    try:
        return float(response.headers.get("retry-after") or "")
    except ValueError:
        return None


class OpenAICompatibleProvider(LLMProvider):
    def __init__(
        self,
        *,
        name: str,
        api_key: str,
        model: str,
        base_url: str,
        client: httpx.Client | None = None,
    ) -> None:
        self.name = name
        self.model = model
        self._base_url = base_url.rstrip("/")
        self._client = client or httpx.Client(
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
                "HTTP-Referer": "https://github.com/Allankw-dev/devpilot",
            },
            timeout=None,
        )

    def generate(self, request: GenerationRequest, *, timeout: float) -> GenerationResult:
        response = self._post(_payload(self.model, request), timeout)
        self._raise_for_status(response)
        return self._result(response)

    def _post(self, payload: dict[str, Any], timeout: float) -> httpx.Response:
        try:
            return self._client.post(
                f"{self._base_url}/chat/completions", json=payload, timeout=timeout
            )
        except httpx.TimeoutException as exc:
            raise LLMTimeout(f"The request to {self.name} timed out") from exc
        except httpx.HTTPError as exc:
            raise LLMUnavailable(f"Could not reach {self.name}") from exc

    def _raise_for_status(self, response: httpx.Response) -> None:
        """Our own words for a refusal; the provider's text may repeat what was sent."""
        status = response.status_code
        if status < 400:
            return
        if status == 429:
            raise LLMRateLimited(f"{self.name} rate limit reached", _retry_after(response))
        if status in (401, 403):
            raise LLMAuthError(f"{self.name} rejected the API key")
        if status in (408, 504):
            raise LLMTimeout(f"The request to {self.name} timed out")
        if status >= 500:
            raise LLMUnavailable(f"{self.name} returned {status}")
        raise LLMBadRequest(f"{self.name} rejected the request ({status})")

    def _result(self, response: httpx.Response) -> GenerationResult:
        try:
            data = response.json()
            choice = data["choices"][0]
            message = choice["message"]
        except (KeyError, IndexError, json.JSONDecodeError, TypeError) as exc:
            raise LLMInvalidOutput(f"{self.name} returned an invalid response") from exc

        text = str(message.get("content") or "")
        raw_calls = message.get("tool_calls") or []
        calls = tuple(self._tool_call(call) for call in raw_calls)
        usage = data.get("usage") or {}
        return GenerationResult(
            text=text,
            tool_calls=calls,
            usage=Usage(
                input_tokens=int(usage.get("prompt_tokens") or 0),
                output_tokens=int(usage.get("completion_tokens") or 0),
            ),
            model=str(data.get("model") or self.model),
            finish_reason=(
                "tool_calls" if calls else _FINISH.get(str(choice.get("finish_reason")), "other")
            ),
            assistant_message=Message(
                role="assistant",
                content=text,
                tool_calls=calls,
                provider_data={"tool_calls": raw_calls} if raw_calls else None,
            ),
        )

    def _tool_call(self, call: dict[str, Any]) -> ToolCall:
        function = call.get("function") or {}
        arguments = function.get("arguments") or "{}"
        if isinstance(arguments, str):
            try:
                arguments = json.loads(arguments)
            except json.JSONDecodeError as exc:
                raise LLMBadRequest(f"{self.name} returned invalid tool arguments") from exc
        return ToolCall(
            id=str(call.get("id") or ""),
            name=str(function.get("name") or ""),
            arguments=dict(arguments),
        )

    def embed(
        self, texts: Sequence[str], *, task: EmbeddingTask, timeout: float
    ) -> EmbeddingResult:
        raise LLMNotSupported(f"{self.name} is generation-only")
