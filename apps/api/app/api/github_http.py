"""GitHub client errors as HTTP errors a person can act on, for routes that read GitHub live."""

from fastapi import HTTPException, status

from app.services.github.client import GitHubError, GitHubNotConfigured, GitHubRateLimited


def github_http_error(exc: GitHubError, gone: str) -> HTTPException:
    """`gone` is what to say when GitHub answers 404 or 410 (deleted, transferred, turned off)."""
    if isinstance(exc, GitHubNotConfigured):
        return HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(exc))
    if isinstance(exc, GitHubRateLimited):
        return HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS, "GitHub is rate limiting us. Try again later."
        )
    if exc.status in (404, 410):
        return HTTPException(status.HTTP_404_NOT_FOUND, gone)
    return HTTPException(status.HTTP_502_BAD_GATEWAY, "Could not reach GitHub")
