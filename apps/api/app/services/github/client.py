"""Minimal GitHub REST client for a GitHub App.

- Authenticates as the App with a short-lived RS256 JWT, and as an installation with a
  one-hour installation token that is cached in memory only (never stored or logged).
- Retries transient failures, and raises a distinct error when GitHub rate-limits us.
- Tokens never leave the server.
"""

import io
import logging
import random
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from typing import IO, Any
from urllib.parse import quote

import httpx
import jwt

from app.core.config import Settings

logger = logging.getLogger(__name__)


class GitHubError(Exception):
    def __init__(self, message: str, status: int | None = None) -> None:
        super().__init__(message)
        self.status = status


class GitHubNotConfigured(GitHubError):
    """Required GitHub App settings are missing."""


class GitHubWriteNotAllowed(GitHubError):
    """The installation hasn't granted write access to pull requests."""


class GitHubWriteRefused(GitHubError):
    """GitHub answered a comment with an error, so nothing was written."""


class GitHubUnconfirmed(GitHubError):
    """A write got no clear answer, so it may or may not have happened."""


class GitHubRateLimited(GitHubError):
    def __init__(self, message: str, reset_at: int | None = None) -> None:
        super().__init__(message, status=429)
        self.reset_at = reset_at


# Everything DevPilot reads. Everyday tokens get no more than this, even when the app was granted
# write access so that briefs can be posted.
READS = ("metadata", "contents", "pull_requests", "issues", "actions")


class GitHubClient:
    def __init__(
        self,
        settings: Settings,
        *,
        transport: httpx.BaseTransport | None = None,
        sleep: Callable[[float], None] = time.sleep,
        clock: Callable[[], float] = time.time,
        jitter: Callable[[], float] = random.random,
        max_attempts: int = 3,
    ) -> None:
        self._s = settings
        self._http = httpx.Client(transport=transport, timeout=15.0)
        self._sleep = sleep
        self._clock = clock
        self._jitter = jitter
        self._max_attempts = max_attempts
        self._tokens: dict[int, tuple[str, float]] = {}
        self._lock = threading.Lock()

    # ---------- authentication ----------

    def app_jwt(self) -> str:
        app_id = (self._s.github_app_id or "").strip()
        key = self._s.github_private_key()
        if not app_id or not key:
            raise GitHubNotConfigured("GitHub App ID or private key is not configured")
        now = int(self._clock())
        # GitHub allows at most 10 minutes; iat is backdated to tolerate clock drift.
        return jwt.encode(
            {"iat": now - 60, "exp": now + 540, "iss": app_id}, key, algorithm="RS256"
        )

    def installation_token(self, installation_id: int) -> str:
        with self._lock:
            cached = self._tokens.get(installation_id)
            if cached and cached[1] - 60 > self._clock():
                return cached[0]

        data = self._mint(installation_id)
        granted = data.get("permissions") or {}
        if any(level != "read" for level in granted.values()):
            only = {name: "read" for name in READS if name in granted}
            data = self._mint(installation_id, {"permissions": only})
        token = str(data["token"])
        expires = datetime.fromisoformat(str(data["expires_at"]).replace("Z", "+00:00"))
        with self._lock:
            self._tokens[installation_id] = (token, expires.astimezone(UTC).timestamp())
        return token

    def _mint(self, installation_id: int, scope: dict[str, Any] | None = None) -> dict[str, Any]:
        data: dict[str, Any] = self._json(
            "POST",
            f"/app/installations/{installation_id}/access_tokens",
            bearer=self.app_jwt(),
            json_body=scope,
            expected=(201,),
        )
        return data

    def forget_installation(self, installation_id: int) -> None:
        with self._lock:
            self._tokens.pop(installation_id, None)

    # ---------- low-level request ----------

    def _headers(self, bearer: str) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {bearer}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": self._s.github_api_version,
            "User-Agent": "devpilot",
        }

    def _send(
        self,
        method: str,
        url: str,
        *,
        headers: dict[str, str],
        params: dict[str, Any] | None = None,
        json_body: dict[str, Any] | None = None,
        attempts: int | None = None,
    ) -> httpx.Response:
        last: Exception | None = None
        attempts = attempts or self._max_attempts
        for attempt in range(attempts):
            try:
                resp = self._http.request(
                    method, url, headers=headers, params=params, json=json_body
                )
            except httpx.TransportError as exc:
                last = exc
            else:
                if resp.status_code < 500:
                    return resp
                last = GitHubError(f"GitHub returned {resp.status_code}", resp.status_code)
            if attempt < attempts - 1:
                self._pause(attempt)
        raise GitHubError(f"GitHub is unreachable or failing: {last}") from last

    def _pause(self, attempt: int) -> None:
        """Half a second, then a second..., each up to half as long again, so that requests which
        failed together don't all come back together."""
        base = 0.5 * (2**attempt)
        self._sleep(base + base * 0.5 * self._jitter())

    @staticmethod
    def _check_rate_limit(resp: httpx.Response) -> None:
        if resp.status_code not in (403, 429):
            return
        limited = (
            resp.headers.get("x-ratelimit-remaining") == "0"
            or "retry-after" in resp.headers
            or "rate limit" in resp.text.lower()
        )
        if limited:
            reset = resp.headers.get("x-ratelimit-reset")
            raise GitHubRateLimited(
                "GitHub rate limit reached", int(reset) if reset and reset.isdigit() else None
            )

    def _json(
        self,
        method: str,
        path: str,
        *,
        bearer: str,
        params: dict[str, Any] | None = None,
        json_body: dict[str, Any] | None = None,
        expected: tuple[int, ...] = (200,),
    ) -> Any:
        resp = self._send(
            method,
            f"{self._s.github_api_url.rstrip('/')}{path}",
            headers=self._headers(bearer),
            params=params,
            json_body=json_body,
        )
        self._check_rate_limit(resp)
        if resp.status_code not in expected:
            raise GitHubError(f"GitHub API {method} {path} failed", resp.status_code)
        return resp.json()

    # ---------- as the App ----------

    def get_installation(self, installation_id: int) -> dict[str, Any]:
        data: dict[str, Any] = self._json(
            "GET", f"/app/installations/{installation_id}", bearer=self.app_jwt()
        )
        return data

    # ---------- as a user (used once, during connect) ----------

    def exchange_code(self, code: str) -> str:
        client_id = (self._s.github_client_id or "").strip()
        secret = (
            self._s.github_client_secret.get_secret_value() if self._s.github_client_secret else ""
        )
        if not client_id or not secret:
            raise GitHubNotConfigured("GitHub client id/secret is not configured")
        resp = self._send(
            "POST",
            f"{self._s.github_web_url.rstrip('/')}/login/oauth/access_token",
            headers={"Accept": "application/json", "User-Agent": "devpilot"},
            json_body={"client_id": client_id, "client_secret": secret, "code": code},
        )
        body = resp.json() if resp.status_code == 200 else {}
        token = body.get("access_token")
        if not isinstance(token, str) or not token:
            # GitHub answers 200 with {"error": "bad_verification_code"} for a bad or used code
            raise GitHubError("GitHub rejected the authorization code", 400)
        return token

    def user_installation_ids(self, user_token: str) -> set[int]:
        ids: set[int] = set()
        for page in range(1, 6):
            data = self._json(
                "GET",
                "/user/installations",
                bearer=user_token,
                params={"per_page": 100, "page": page},
            )
            items = data.get("installations", [])
            ids.update(int(i["id"]) for i in items)
            if len(items) < 100:
                break
        return ids

    # ---------- as an installation ----------

    def installation_get(
        self, installation_id: int, path: str, params: dict[str, Any] | None = None
    ) -> Any:
        try:
            return self._json(
                "GET", path, bearer=self.installation_token(installation_id), params=params
            )
        except GitHubError as exc:
            if exc.status != 401:
                raise
        # A cached token can be revoked early (e.g. the app was uninstalled). Mint a fresh one
        # once; if the installation is gone, that request fails with a clear 404.
        self.forget_installation(installation_id)
        return self._json(
            "GET", path, bearer=self.installation_token(installation_id), params=params
        )

    def installation_paginate(
        self,
        installation_id: int,
        path: str,
        params: dict[str, Any] | None = None,
        *,
        key: str | None = None,
        per_page: int = 100,
        max_pages: int = 5,
    ) -> tuple[list[dict[str, Any]], bool]:
        """Collect pages. Returns (items, complete). complete is False if max_pages cut it short."""
        items: list[dict[str, Any]] = []
        for page in range(1, max_pages + 1):
            data = self.installation_get(
                installation_id, path, {**(params or {}), "per_page": per_page, "page": page}
            )
            batch = data.get(key, []) if key else data
            items.extend(batch)
            if len(batch) < per_page:
                return items, True
        return items, False

    # ---------- the merge brief's comment: the only writes to GitHub ----------

    def _comment_token(self, installation_id: int, repository_id: int) -> str:
        """A token for one repository that can only write to pull requests. Never cached."""
        try:
            data = self._mint(
                installation_id,
                {"repository_ids": [repository_id], "permissions": {"pull_requests": "write"}},
            )
        except GitHubRateLimited:
            raise
        except GitHubError as exc:
            if exc.status in (403, 422):  # GitHub won't give more than was granted
                raise GitHubWriteNotAllowed(
                    "The GitHub App may not write to pull requests", exc.status
                ) from exc
            raise
        return str(data["token"])

    def find_own_comment(
        self, installation_id: int, full_name: str, number: int, marker: str
    ) -> int | None:
        """The comment this app wrote on a pull request, recognised by `marker`. Anyone can type
        the marker, so it counts only on a comment GitHub says came from this app."""
        ours = {(self._s.github_app_id or "").strip(), (self._s.github_client_id or "").strip()}
        ours.discard("")
        comments, _ = self.installation_paginate(
            installation_id, f"/repos/{full_name}/issues/{number}/comments"
        )
        for c in comments:
            via = c.get("performed_via_github_app") or {}
            by_us = bool({str(via.get("id")), str(via.get("client_id"))} & ours)
            if by_us and str(c.get("body") or "").startswith(marker):
                return int(c["id"])
        return None

    def create_pull_request_comment(
        self, installation_id: int, repository_id: int, full_name: str, number: int, body: str
    ) -> int:
        """Add a comment; returns its id. Tried once: a retry after a lost answer would add two."""
        token = self._comment_token(installation_id, repository_id)
        try:
            resp = self._send(
                "POST",
                f"{self._s.github_api_url.rstrip('/')}/repos/{full_name}/issues/{number}/comments",
                headers=self._headers(token),
                json_body={"body": body},
                attempts=1,
            )
        except GitHubError as exc:
            raise GitHubUnconfirmed("GitHub didn't confirm the comment") from exc
        self._check_write(resp)
        return int(resp.json()["id"])

    def update_pull_request_comment(
        self, installation_id: int, repository_id: int, full_name: str, comment_id: int, body: str
    ) -> None:
        """Replace a comment's text. Safe to retry: the result is the same."""
        token = self._comment_token(installation_id, repository_id)
        resp = self._send(
            "PATCH",
            f"{self._s.github_api_url.rstrip('/')}/repos/{full_name}/issues/comments/{comment_id}",
            headers=self._headers(token),
            json_body={"body": body},
        )
        self._check_write(resp)

    def _check_write(self, resp: httpx.Response) -> None:
        self._check_rate_limit(resp)
        if resp.status_code not in (200, 201):
            raise GitHubWriteRefused("GitHub refused the comment", resp.status_code)

    # ---------- repository snapshots (for indexing) ----------

    def installation_head_sha(
        self, installation_id: int, full_name: str, branch: str
    ) -> str | None:
        """Commit sha at the tip of `branch`, or None for an empty repository."""
        try:
            data = self.installation_get(
                installation_id, f"/repos/{full_name}/commits/{quote(branch, safe='')}"
            )
        except GitHubError as exc:
            if exc.status == 409:  # "Git Repository is empty."
                return None
            raise
        sha = str(data.get("sha") or "")
        if len(sha) != 40:
            raise GitHubError("GitHub returned an unexpected commit")
        return sha

    @contextmanager
    def installation_archive(
        self, installation_id: int, full_name: str, ref: str, *, max_bytes: int
    ) -> Iterator[IO[bytes]]:
        """Stream a repository snapshot (.tar.gz) without holding it in memory or on disk.

        GitHub answers with a redirect to a download host; httpx drops our Authorization header
        when a redirect leaves the original host, so the token is never sent there. Reading
        stops with an error once `max_bytes` have arrived.
        """
        base = self._s.github_api_url.rstrip("/")
        url = f"{base}/repos/{full_name}/tarball/{quote(ref, safe='')}"
        resp = self._open_download(installation_id, url, "the repository archive")
        try:
            yield io.BufferedReader(_ByteStream(resp.iter_raw(), max_bytes), 64 * 1024)
        finally:
            resp.close()

    def _open_download(self, installation_id: int, url: str, what: str) -> httpx.Response:
        """An open 200 answer whose body has not been read yet; the caller closes it. A lost
        connection or an error on GitHub's side is tried again, a refusal is not."""
        attempt = 0
        renewed = False
        while True:
            headers = self._headers(self.installation_token(installation_id))
            request = self._http.build_request("GET", url, headers=headers, timeout=60.0)
            try:
                resp = self._http.send(request, stream=True, follow_redirects=True)
                if resp.status_code == 200:
                    return resp
                resp.read()  # also gives the connection back
            except httpx.TransportError as exc:
                problem = GitHubError(f"Could not download {what}: {exc}")
                problem.__cause__ = exc
            else:
                if resp.status_code == 401 and not renewed:  # revoked early: mint a new one once
                    renewed = True
                    self.forget_installation(installation_id)
                    continue
                self._check_rate_limit(resp)
                problem = GitHubError(f"GitHub did not provide {what}", resp.status_code)
                if resp.status_code < 500:
                    raise problem
            attempt += 1
            if attempt >= self._max_attempts:
                raise problem
            self._pause(attempt - 1)

    def installation_job_log(
        self, installation_id: int, full_name: str, job_id: int, *, max_bytes: int
    ) -> tuple[str, bool]:
        """The END of one workflow job's log as text, and whether earlier output was cut off.

        GitHub answers with a redirect to a signed download URL; httpx drops our Authorization
        header when a redirect leaves the original host, so the token is never sent there.
        Only the last `max_bytes` are kept (a failure is almost always near the end), and
        reading stops after a hard cap so a runaway log can't tie up the worker.
        """
        base = self._s.github_api_url.rstrip("/")
        url = f"{base}/repos/{full_name}/actions/jobs/{int(job_id)}/logs"
        hard_cap = max(max_bytes * 20, 20_000_000)
        for last in (False, True):  # opening it has tries of its own
            resp = self._open_download(installation_id, url, "the job log")
            try:
                return _end_of(resp, max_bytes, hard_cap)
            except httpx.TransportError as exc:  # it stopped halfway: read it once more
                if last:
                    raise GitHubError(f"The log download was interrupted: {exc}") from exc
            finally:
                resp.close()
            self._pause(0)
        raise AssertionError("unreachable")  # pragma: no cover


def _end_of(resp: httpx.Response, max_bytes: int, hard_cap: int) -> tuple[str, bool]:
    """The last `max_bytes` of a body as text, and whether anything before them was cut off."""
    tail = b""
    seen = 0
    cut = False
    for chunk in resp.iter_raw():
        seen += len(chunk)
        tail += chunk
        if len(tail) > max_bytes * 2:
            tail = tail[-max_bytes:]
            cut = True
        if seen > hard_cap:
            raise GitHubError("The job log is larger than the allowed size", 413)
    if len(tail) > max_bytes:
        tail = tail[-max_bytes:]
        cut = True
    text = tail.decode("utf-8", errors="replace")
    if cut:
        text = text.split("\n", 1)[1] if "\n" in text else text  # drop a torn line
    return text, cut


class _ByteStream(io.RawIOBase):
    """File-like view of an HTTP body that refuses to deliver more than `max_bytes`."""

    def __init__(self, chunks: Iterator[bytes], max_bytes: int) -> None:
        self._chunks = chunks
        self._max = max_bytes
        self._seen = 0
        self._buf = b""

    def readable(self) -> bool:
        return True

    def readinto(self, buffer: Any) -> int:
        if not self._buf:
            try:
                self._buf = next(self._chunks)
            except StopIteration:
                return 0
            except httpx.TransportError as exc:
                raise GitHubError(f"The download was interrupted: {exc}") from exc
            self._seen += len(self._buf)
            if self._seen > self._max:
                raise GitHubError("The repository archive is larger than the allowed size", 413)
        n = min(len(buffer), len(self._buf))
        buffer[:n] = self._buf[:n]
        self._buf = self._buf[n:]
        return n
