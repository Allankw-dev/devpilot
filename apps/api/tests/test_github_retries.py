"""Short GitHub problems: what is tried again, and what must not be."""

from collections.abc import Callable
from typing import Any

import httpx
import pytest

from app.core.config import Settings
from app.services.github.client import GitHubClient, GitHubError, GitHubRateLimited
from tests.ci_helpers import REPO
from tests.github_helpers import INSTALLATION_ID, FakeGitHub

Problem = Callable[[httpx.Request], httpx.Response]


def lost(request: httpx.Request) -> httpx.Response:
    raise httpx.ConnectError("connection reset", request=request)


def bad_gateway(_: httpx.Request) -> httpx.Response:
    return httpx.Response(502)


class Flaky:
    """The pretend GitHub, with problems in front of it for requests whose address has `part`."""

    def __init__(self, fake: FakeGitHub, settings: Settings, part: str, *problems: Problem) -> None:
        self.asked = 0
        self.sleeps: list[float] = []

        def handler(request: httpx.Request) -> httpx.Response:
            if part in str(request.url):
                self.asked += 1
                if self.asked <= len(problems):
                    return problems[self.asked - 1](request)
            answer: Any = fake.handler(request)
            return answer  # type: ignore[no-any-return]

        self.client = GitHubClient(
            settings,
            transport=httpx.MockTransport(handler),
            sleep=self.sleeps.append,
            jitter=lambda: 1.0,
        )

    def log(self) -> str:
        return self.client.installation_job_log(INSTALLATION_ID, REPO, 1, max_bytes=1000)[0]

    def archive(self) -> bytes:
        with self.client.installation_archive(
            INSTALLATION_ID, REPO, "a" * 40, max_bytes=1_000_000
        ) as file:
            return file.read()


@pytest.fixture
def github(fake_github: FakeGitHub) -> FakeGitHub:
    fake_github.data[REPO].setdefault("job_logs", {})[1] = "the log\n"
    fake_github.data[REPO]["files"] = {"a.py": "x = 1\n"}
    return fake_github


@pytest.mark.parametrize("problem", [lost, bad_gateway])
def test_a_download_is_tried_again(
    github: FakeGitHub, gh_settings: Settings, problem: Problem
) -> None:
    log = Flaky(github, gh_settings, "/actions/jobs/", problem, problem)
    assert log.log() == "the log\n" and log.asked == 3
    archive = Flaky(github, gh_settings, "/tarball/", problem, problem)
    assert archive.archive().startswith(b"\x1f\x8b") and archive.asked == 3


def test_a_download_host_that_fails_is_tried_again_from_the_start(
    github: FakeGitHub, gh_settings: Settings
) -> None:
    flaky = Flaky(github, gh_settings, "codeload.github.com", bad_gateway)
    assert flaky.archive() and flaky.asked == 2
    assert github.codeload_auth == [None]  # the token still never goes there


def test_a_log_that_stops_halfway_is_read_again(github: FakeGitHub, gh_settings: Settings) -> None:
    def half(request: httpx.Request) -> httpx.Response:
        def body() -> Any:
            yield b"half a l"
            raise httpx.ReadError("connection reset", request=request)

        return httpx.Response(200, content=body())

    flaky = Flaky(github, gh_settings, "/logs/1", half)
    assert flaky.log() == "the log\n" and flaky.asked == 2


def test_it_gives_up_after_three_tries_and_keeps_the_status(
    github: FakeGitHub, gh_settings: Settings
) -> None:
    down = Flaky(github, gh_settings, "/tarball/", *[bad_gateway] * 9)
    with pytest.raises(GitHubError) as info:
        down.archive()
    assert info.value.status == 502 and down.asked == 3 and len(down.sleeps) == 2
    gone = Flaky(github, gh_settings, "/tarball/", *[lost] * 9)
    with pytest.raises(GitHubError) as info:
        gone.archive()
    assert info.value.status is None and gone.asked == 3


def test_a_refusal_or_a_rate_limit_is_not_tried_again(
    github: FakeGitHub, gh_settings: Settings
) -> None:
    missing = Flaky(github, gh_settings, "/tarball/", lambda _: httpx.Response(404))
    with pytest.raises(GitHubError) as info:
        missing.archive()
    assert info.value.status == 404 and missing.asked == 1
    limited = Flaky(
        github, gh_settings, "/tarball/", lambda _: httpx.Response(429, headers={"retry-after": "60"})
    )
    with pytest.raises(GitHubRateLimited):
        limited.archive()
    assert limited.asked == 1 and limited.sleeps == []


def test_a_revoked_token_is_replaced_once(github: FakeGitHub, gh_settings: Settings) -> None:
    def revoked(_: httpx.Request) -> httpx.Response:
        return httpx.Response(401)

    once = Flaky(github, gh_settings, "/tarball/", revoked)
    assert once.archive() and once.asked == 2 and once.sleeps == []
    always = Flaky(github, gh_settings, "/tarball/", *[revoked] * 9)
    with pytest.raises(GitHubError) as info:
        always.archive()
    assert info.value.status == 401 and always.asked == 2


def test_an_error_in_the_code_reading_the_archive_is_passed_on(
    github: FakeGitHub, gh_settings: Settings
) -> None:
    flaky = Flaky(github, gh_settings, "/tarball/")
    with pytest.raises(ValueError, match="ours"):
        with flaky.client.installation_archive(
            INSTALLATION_ID, REPO, "a" * 40, max_bytes=1_000_000
        ):
            raise ValueError("ours")
    assert flaky.asked == 1


def test_waits_grow_and_are_spread_out(github: FakeGitHub, gh_settings: Settings) -> None:
    """Without the spread, everyone who failed together would come back together."""
    flaky = Flaky(github, gh_settings, "/installation/repositories", bad_gateway, bad_gateway)
    flaky.client.installation_get(INSTALLATION_ID, "/installation/repositories")
    assert flaky.sleeps == [0.75, 1.5]  # 0.5 and 1.0, plus up to half again
