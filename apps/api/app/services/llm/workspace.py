"""Which AI provider a workspace runs on: its own keys, or the server's (docs/AI.md).

A workspace that has added any key of its own uses only its own, for answers and for embeddings: its
code never goes out through the operator's account, and the operator's quota is never spent on it.
A workspace without one uses the server's settings, if the operator filled them in.
"""

import threading
import uuid
from collections import OrderedDict
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Literal, get_args

from pydantic import SecretStr
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings
from app.core.secrets import SecretUnreadable, secret_box
from app.db.models import AiKey
from app.services.llm.errors import LLMKeyUnreadable, LLMNotConfigured, LLMNoWorkspaceKey
from app.services.llm.factory import build_llm_service, get_llm_service, server_fallbacks
from app.services.llm.service import LLMService

Provider = Literal["gemini", "anthropic", "groq", "openrouter"]
PROVIDERS: tuple[Provider, ...] = get_args(Provider)
EMBEDDING_PROVIDER: Provider = "gemini"  # the only one with embeddings, so code search needs it

# What background jobs use. They pass their own session, so the key is read as the organization
# the job acts for, with the database's isolation on.
LLMGetter = Callable[[Session, uuid.UUID], LLMService]


@dataclass(frozen=True)
class AiSetup:
    """What a workspace's AI would run on. Reading it never opens a key."""

    own_keys: bool
    provider: str
    model: str | None
    fallbacks: tuple[str, ...]  # providers tried after the first, in order
    missing: list[str]  # server settings still to fill in; always empty with keys of its own
    embeddings: bool

    @property
    def ready(self) -> bool:
        return not self.missing


def default_model(settings: Settings, provider: str) -> str | None:
    """The operator's *_MODEL name, offered as the default for a workspace's key."""
    model: str | None = getattr(settings, f"{provider}_model")
    return (model or "").strip() or None


def own_keys(db: Session, org_id: uuid.UUID) -> list[AiKey]:
    """The workspace's keys, the one used first at the front."""
    return list(
        db.scalars(
            select(AiKey).where(AiKey.org_id == org_id).order_by(AiKey.position, AiKey.created_at)
        )
    )


def open_key(settings: Settings, row: AiKey) -> str:
    box = secret_box(settings)
    if box is None:
        raise LLMKeyUnreadable
    try:
        return box.open(row.encrypted_key, str(row.org_id), row.provider)
    except SecretUnreadable:
        raise LLMKeyUnreadable from None


def settings_for_keys(settings: Settings, keys: Sequence[tuple[str, str, str]]) -> Settings:
    """The server's settings with its AI keys and models taken out and these (provider, model,
    key), the first one used first, put in. Built by removing every provider rather than only
    the ones replaced, so the server's keys can't be mixed in."""
    changes: dict[str, object] = {"llm_provider": keys[0][0]}
    for name in PROVIDERS:
        changes[f"{name}_api_key"] = None
        changes[f"{name}_model"] = None
    for provider, model, key in keys:
        changes[f"{provider}_api_key"] = SecretStr(key)
        changes[f"{provider}_model"] = model
    return settings.model_copy(update=changes)


def ai_setup(db: Session, settings: Settings, org_id: uuid.UUID) -> AiSetup:
    rows = own_keys(db, org_id)
    if rows:
        return AiSetup(
            own_keys=True,
            provider=rows[0].provider,
            model=rows[0].model,
            fallbacks=tuple(r.provider for r in rows[1:]),
            missing=[],
            embeddings=any(r.provider == EMBEDDING_PROVIDER for r in rows)
            and bool((settings.gemini_embedding_model or "").strip()),
        )
    missing = settings.llm_missing_settings()
    return AiSetup(
        own_keys=False,
        provider=settings.llm_provider,
        model=default_model(settings, settings.llm_provider) if not missing else None,
        fallbacks=tuple(server_fallbacks(settings)) if not missing else (),
        missing=missing,
        embeddings=not settings.embedding_missing_settings(),
    )


@dataclass(frozen=True)
class _Kept:
    settings: Settings
    factory: sessionmaker[Session]
    rows: tuple[tuple[str, str, str], ...]  # provider, model and encrypted key, in order
    service: LLMService


# Services built from workspaces' keys, the most recently used last. The keys are read from the
# database every time and compared, so a change counts at once; only building the SDK clients
# (a few hundred milliseconds) is saved. One entry per workspace, so a replaced key is dropped.
MAX_KEPT_SERVICES = 64
_services: OrderedDict[uuid.UUID, _Kept] = OrderedDict()
_services_lock = threading.Lock()


def workspace_llm(
    db: Session, settings: Settings, org_id: uuid.UUID, factory: sessionmaker[Session]
) -> LLMService:
    """The AI service this workspace uses."""
    rows = own_keys(db, org_id)
    if rows:
        return _service_for(rows, settings, org_id, factory)
    with _services_lock:
        _services.pop(org_id, None)
    try:
        return get_llm_service()
    except LLMNotConfigured:
        if secret_box(settings) is not None:
            raise LLMNoWorkspaceKey from None  # something an admin here can fix themselves
        raise


def _service_for(
    rows: Sequence[AiKey], settings: Settings, org_id: uuid.UUID, factory: sessionmaker[Session]
) -> LLMService:
    current = tuple((r.provider, r.model, r.encrypted_key) for r in rows)
    with _services_lock:
        kept = _services.get(org_id)
        if (
            kept is not None
            and kept.settings is settings
            and kept.factory is factory
            and kept.rows == current
        ):
            _services.move_to_end(org_id)
            return kept.service
        _services.pop(org_id, None)
    keys = [(r.provider, r.model, open_key(settings, r)) for r in rows]
    service = build_llm_service(
        settings_for_keys(settings, keys), factory, fallback_order=[r.provider for r in rows]
    )
    with _services_lock:
        _services[org_id] = _Kept(settings, factory, current, service)
        while len(_services) > MAX_KEPT_SERVICES:
            _services.popitem(last=False)
    return service


def workspace_llm_getter(settings: Settings, factory: sessionmaker[Session]) -> LLMGetter:
    def get(db: Session, org_id: uuid.UUID) -> LLMService:
        return workspace_llm(db, settings, org_id, factory)

    return get
