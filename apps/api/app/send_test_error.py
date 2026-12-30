"""Send one test error to Sentry and say whether it arrived: `python -m app.send_test_error`.

It goes through the same filter as real errors (docs/ERROR_TRACKING.md).
"""

from __future__ import annotations

import logging
import time

import sentry_sdk

from app.core.config import get_settings
from app.core.error_tracking import start_error_tracking

TIMEOUT_SECONDS = 10


class ErrorTrackingTest(Exception):
    """Not a real problem: someone checked that error tracking works."""


def main() -> int:
    if not start_error_tracking(get_settings(), "api"):
        print("SENTRY_DSN is not set, or is not a valid DSN. See docs/ERROR_TRACKING.md.")
        return 1

    problems: list[str] = []
    transport = sentry_sdk.get_client().transport
    if transport is not None:
        transport.on_dropped_event = problems.append  # type: ignore[attr-defined]
    try:
        raise ErrorTrackingTest
    except ErrorTrackingTest:
        logging.getLogger("app.send_test_error").exception("Testing error tracking")
    started = time.monotonic()
    sentry_sdk.flush(TIMEOUT_SECONDS)
    if time.monotonic() - started >= TIMEOUT_SECONDS:
        problems.append("no answer in time")

    if problems:
        print(f"Sentry did not accept the test error ({', '.join(problems)}).")
        return 1
    print("Sentry accepted the test error. It shows up there as ErrorTrackingTest.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
