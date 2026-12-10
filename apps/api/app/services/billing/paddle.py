"""The few Paddle Billing API calls DevPilot makes, and webhook signature checking.

- The API key is server-only. It is sent as a Bearer token and never logged; error messages carry
  only Paddle's HTTP status, never a response body (it can echo what we sent).
- Sandbox and live are separate Paddle accounts with separate keys and URLs (PADDLE_ENVIRONMENT).
"""

import hashlib
import hmac
import logging
import time
import uuid
from typing import Any

import httpx

logger = logging.getLogger(__name__)

BASE_URLS = {"sandbox": "https://sandbox-api.paddle.com", "production": "https://api.paddle.com"}


class PaddleError(Exception):
    """A Paddle API call failed. `status` is None when Paddle could not be reached."""

    def __init__(self, message: str, status: int | None = None) -> None:
        super().__init__(message)
        self.status = status


class PaddleClient:
    def __init__(
        self,
        api_key: str,
        environment: str,
        *,
        transport: httpx.BaseTransport | None = None,
        timeout: float = 15.0,
    ) -> None:
        self._base = BASE_URLS[environment]
        self._http = httpx.Client(
            transport=transport,
            timeout=timeout,
            headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
        )

    def _call(self, method: str, path: str, body: dict[str, Any]) -> dict[str, Any]:
        try:
            response = self._http.request(method, f"{self._base}{path}", json=body)
        except httpx.HTTPError as exc:
            raise PaddleError(f"Paddle could not be reached ({type(exc).__name__})") from None
        if response.status_code >= 400:
            logger.warning("Paddle %s %s failed with HTTP %s", method, path.split("/")[1],
                           response.status_code)
            raise PaddleError(f"Paddle answered {response.status_code}", response.status_code)
        try:
            data = response.json()["data"]
        except (ValueError, KeyError, TypeError):
            raise PaddleError("Paddle sent an unreadable reply", response.status_code) from None
        if not isinstance(data, dict):
            raise PaddleError("Paddle sent an unreadable reply", response.status_code)
        return data

    def create_checkout(
        self, *, price_id: str, org_id: uuid.UUID, customer_id: str | None
    ) -> str:
        """A transaction for one subscription, stamped with the workspace id. Returns its id, which
        the web app opens with Paddle.js. The stamp is set here, on the server, so a browser can't
        attach a payment to another workspace; Paddle copies it to the subscription it creates."""
        body: dict[str, Any] = {
            "items": [{"price_id": price_id, "quantity": 1}],
            "custom_data": {"org_id": str(org_id)},
        }
        if customer_id:
            body["customer_id"] = customer_id
        txn = self._call("POST", "/transactions", body)
        txn_id = txn.get("id")
        if not isinstance(txn_id, str) or not txn_id.startswith("txn_"):
            raise PaddleError("Paddle sent an unreadable reply")
        return txn_id

    def change_price(self, subscription_id: str, price_id: str) -> None:
        """Move a subscription to another price. The difference is charged or credited now
        (prorated); the webhook that follows updates the stored plan."""
        self._call(
            "PATCH",
            f"/subscriptions/{subscription_id}",
            {
                "items": [{"price_id": price_id, "quantity": 1}],
                "proration_billing_mode": "prorated_immediately",
            },
        )

    def portal_url(self, customer_id: str, subscription_id: str | None) -> str:
        """A short-lived link to Paddle's customer portal (card, invoices, cancelling). Not stored:
        its token is temporary."""
        body = {"subscription_ids": [subscription_id]} if subscription_id else {}
        session = self._call("POST", f"/customers/{customer_id}/portal-sessions", body)
        try:
            url = session["urls"]["general"]["overview"]
        except (KeyError, TypeError):
            raise PaddleError("Paddle sent an unreadable reply") from None
        if not isinstance(url, str) or not url.startswith("https://"):
            raise PaddleError("Paddle sent an unreadable reply")
        return url


def valid_signature(
    secret: str,
    body: bytes,
    header: str | None,
    *,
    tolerance_seconds: int,
    now: float | None = None,
) -> bool:
    """Check a `Paddle-Signature` header (`ts=<unix seconds>;h1=<hex HMAC-SHA256>`) over the raw
    body. The signed text is `<ts>:<body>`. Paddle may send more than one h1 while a secret is being
    rotated; any match is enough. A timestamp further than `tolerance_seconds` from now, either way,
    is refused, so a captured request can't be replayed later."""
    if not header or not secret:
        return False
    stamp: str | None = None
    signatures: list[str] = []
    for part in header.split(";"):
        key, _, value = part.strip().partition("=")
        if key == "ts":
            stamp = value
        elif key == "h1" and value:
            signatures.append(value)
    if stamp is None or not stamp.isdigit() or not signatures:
        return False
    if abs((now if now is not None else time.time()) - int(stamp)) > tolerance_seconds:
        return False
    expected = hmac.new(secret.encode(), stamp.encode() + b":" + body, hashlib.sha256).hexdigest()
    # Bytes, not str: compare_digest raises on non-ASCII str (a 500 instead of a 401).
    return any(hmac.compare_digest(expected.encode(), sig.encode()) for sig in signatures)
