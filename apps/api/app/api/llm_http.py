"""One place that turns AI errors into HTTP responses, so no route leaks provider details."""

from fastapi import HTTPException, status

from app.services.llm.errors import (
    LLMAuthError,
    LLMBudgetExhausted,
    LLMBusy,
    LLMError,
    LLMNotConfigured,
    LLMQuotaExhausted,
    LLMRateLimited,
    LLMTimeout,
)

NO_EMBEDDINGS = (
    "Embeddings are not configured. Searching code and asking about it need a Gemini key. "
    "Ask a workspace admin."
)


def llm_http_error(exc: LLMError) -> HTTPException:
    if isinstance(exc, LLMNotConfigured):
        return HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(exc))
    if isinstance(exc, LLMAuthError):
        return HTTPException(
            status.HTTP_502_BAD_GATEWAY,
            "The AI provider rejected the API key, or the key can't use the configured model.",
        )
    if isinstance(exc, LLMBudgetExhausted):  # our own budget: say when it resets
        return HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            exc.user_message(),
            headers={"Retry-After": str(int(exc.retry_after or 60))},
        )
    if isinstance(exc, LLMQuotaExhausted):
        return HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, exc.user_message())
    if isinstance(exc, LLMBusy):  # our own cap on simultaneous calls, not the provider's
        return HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "DevPilot is handling a lot of AI work right now. Try again in a minute.",
            headers={"Retry-After": str(int(exc.retry_after or 30))},
        )
    if isinstance(exc, LLMRateLimited):
        return HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS, "The AI provider is rate limiting us"
        )
    if isinstance(exc, LLMTimeout):
        return HTTPException(status.HTTP_504_GATEWAY_TIMEOUT, "The AI provider timed out")
    return HTTPException(status.HTTP_502_BAD_GATEWAY, f"The AI provider call failed ({exc.code})")
