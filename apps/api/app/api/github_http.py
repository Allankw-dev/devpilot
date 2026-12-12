"""GitHub client errors as HTTP errors a person can act on, for routes that read GitHub live."""

from fastapi import HTTPException, status

from app.services.github.client import (
    GitHubError,
    GitHubNotConfigured,
    GitHubRateLimited,
    GitHubUnconfirmed,
    GitHubWriteNotAllowed,
    GitHubWriteRefused,
)


def github_http_error(exc: GitHubError, gone: str) -> HTTPException:
    """`gone` is what to say when GitHub answers 404 or 410 (deleted, transferred, turned off)."""
    if isinstance(exc, GitHubNotConfigured):
        return HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(exc))
    if isinstance(exc, GitHubRateLimited):
        return HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS, "GitHub is rate limiting us. Try again later."
        )
    if isinstance(exc, GitHubWriteNotAllowed):
        return HTTPException(
            status.HTTP_409_CONFLICT,
            "The GitHub App may not comment here. It needs the permission Pull requests: write, "
            "approved on GitHub by the account's owner (docs/GITHUB.md).",
        )
    if isinstance(exc, GitHubUnconfirmed):
        return HTTPException(
            status.HTTP_502_BAD_GATEWAY,
            "GitHub didn't confirm the comment. Try again: if it did arrive, it will be updated "
            "and won't be posted twice.",
        )
    if isinstance(exc, GitHubWriteRefused) and exc.status in (403, 422):
        return HTTPException(
            status.HTTP_409_CONFLICT,
            "GitHub refused the comment. The pull request may be locked, or its repository "
            "archived.",
        )
    if exc.status in (404, 410):
        return HTTPException(status.HTTP_404_NOT_FOUND, gone)
    return HTTPException(status.HTTP_502_BAD_GATEWAY, "Could not reach GitHub")
