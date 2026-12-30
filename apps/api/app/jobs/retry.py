"""How long a job waits before it is tried again after a short problem (a rate limit, an outage)."""


def retry_delay(retries: int) -> int:
    """Seconds before the next automatic attempt: 1 minute, 2, 4, 8, 10, 10..."""
    return min(60 * (1 << retries), 600)
