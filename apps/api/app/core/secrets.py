"""Encrypting the few secrets the database has to hold (today: workspaces' AI provider keys).

SECRETS_ENCRYPTION_KEY holds one or more Fernet keys (AES-128-CBC with HMAC-SHA256), comma
separated. The first one encrypts; all of them decrypt, so a new key can be put in front of the old
one. Without it nothing can be stored or read back, and a database dump alone gives nothing away.

A sealed value also records what it was sealed for (here: which workspace and provider) and only
opens for that, so a row copied to another workspace is useless there.
"""

import json
from collections.abc import Sequence
from typing import TYPE_CHECKING

from cryptography.fernet import Fernet, InvalidToken, MultiFernet

if TYPE_CHECKING:
    from app.core.config import Settings


class SecretUnreadable(Exception):
    """The value was sealed with a key this server doesn't have, or for something else."""


class SecretBox:
    def __init__(self, keys: Sequence[str]) -> None:
        self._fernet = MultiFernet([Fernet(k) for k in keys])

    def seal(self, value: str, *context: str) -> str:
        payload = json.dumps({"for": context, "value": value})
        return self._fernet.encrypt(payload.encode()).decode()

    def open(self, sealed: str, *context: str) -> str:
        try:
            payload = json.loads(self._fernet.decrypt(sealed.encode()))
        except InvalidToken:
            raise SecretUnreadable from None
        if payload["for"] != list(context):
            raise SecretUnreadable
        return str(payload["value"])


def encryption_keys(text: str) -> list[str]:
    return [k for part in text.split(",") if (k := part.strip())]


def secret_box(settings: "Settings") -> SecretBox | None:
    """None when SECRETS_ENCRYPTION_KEY is not set or not valid (Settings.unsafe_settings() says
    which): whatever needs to store a secret is then switched off."""
    configured = settings.secrets_encryption_key
    keys = encryption_keys(configured.get_secret_value()) if configured else []
    if not keys:
        return None
    try:
        return SecretBox(keys)
    except ValueError:
        return None
