"""A workspace's own AI provider keys (docs/AI.md, "Workspace keys"). Admins only. A key goes in and
never comes back out: no response, log line or audit entry holds any part of one."""

import logging
import uuid
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.api.deps import AdminCtx, DbSession, OrgContext, get_session_factory_dep
from app.core.config import Settings, get_settings
from app.core.secrets import SecretBox, secret_box
from app.db.models import AiKey
from app.schemas import AiKeyIn, AiKeyOut, AiKeySavedOut, AiKeysOut, AiProviderOut
from app.services.audit import record_audit
from app.services.limits import enforce_user_rate
from app.services.llm import CallContext, LLMError, factory
from app.services.llm.errors import (
    LLMAuthError,
    LLMKeyUnreadable,
    LLMQuotaExhausted,
    LLMRateLimited,
    LLMTimeout,
    LLMUnavailable,
)
from app.services.llm.service import CONNECTION_TEST, LLMService
from app.services.llm.usage import DbUsageRecorder
from app.services.llm.workspace import (
    EMBEDDING_PROVIDER,
    PROVIDERS,
    Provider,
    default_model,
    open_key,
    own_keys,
    settings_for_keys,
)

logger = logging.getLogger(__name__)
router = APIRouter(tags=["ai"])

Config = Annotated[Settings, Depends(get_settings)]
Factory = Annotated[sessionmaker[Session], Depends(get_session_factory_dep)]
CHECK_TIMEOUT_SECONDS = 30.0


def _find(db: Session, org_id: uuid.UUID, provider: str) -> AiKey | None:
    return db.scalar(
        select(AiKey)
        .where(AiKey.org_id == org_id, AiKey.provider == provider)
        .execution_options(populate_existing=True)
    )


def _key_or_404(db: Session, org_id: uuid.UUID, provider: str) -> AiKey:
    row = _find(db, org_id, provider)
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "This workspace has no key for it")
    return row


def _audit(db: Session, ctx: OrgContext, action: str, details: dict[str, object]) -> None:
    record_audit(
        db,
        org_id=ctx.org.id,
        actor_id=ctx.user.id,
        action=action,
        target_type="ai_key",
        details=details,
    )


@router.get("/orgs/{org_id}/ai/keys", response_model=AiKeysOut)
def list_ai_keys(ctx: AdminCtx, db: DbSession, settings: Config) -> AiKeysOut:
    """Which providers this workspace has a key for, the one used first at the front."""
    return AiKeysOut(
        available=secret_box(settings) is not None,
        providers=[
            AiProviderOut(
                provider=p,
                default_model=default_model(settings, p),
                embeddings=p == EMBEDDING_PROVIDER
                and bool((settings.gemini_embedding_model or "").strip()),
            )
            for p in PROVIDERS
        ],
        keys=[
            AiKeyOut(provider=r.provider, model=r.model, updated_at=r.updated_at)
            for r in own_keys(db, ctx.org.id)
        ],
    )


def _check(
    settings: Settings,
    sessions: sessionmaker[Session],
    ctx: OrgContext,
    keyed: tuple[str, str, str],
) -> str | None:
    """Try the key with one tiny request. None when it answered, a note when the provider knows
    the key but won't answer now; anything else refuses it, so nothing is saved."""
    provider = factory.build_provider(keyed[0], settings_for_keys(settings, [keyed]))
    assert provider is not None  # its key and model were just given
    service = LLMService(
        provider,
        recorder=DbUsageRecorder(sessions),
        timeout_seconds=min(CHECK_TIMEOUT_SECONDS, settings.llm_timeout_seconds),
        max_attempts=1,
    )
    try:
        service.generate(
            CONNECTION_TEST, CallContext(feature="ai_test", org_id=ctx.org.id, user_id=ctx.user.id)
        )
    except (LLMQuotaExhausted, LLMRateLimited):
        return (
            "Saved, but the provider says this key has reached its limit for now, so the model "
            "could not be tried."
        )
    except LLMAuthError as exc:
        raise HTTPException(
            422,
            "The provider rejected this key, or the key may not use this model. Nothing was saved.",
        ) from exc
    except (LLMTimeout, LLMUnavailable) as exc:
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY,
            "The provider could not be reached to check the key. Nothing was saved. Try again.",
        ) from exc
    except LLMError as exc:
        logger.info("AI key check refused: %s", exc.code)
        raise HTTPException(
            422,
            f"The provider refused the test request ({exc.code}). Check the model name and that "
            "the account may use it. Nothing was saved.",
        ) from exc
    return None


def _store(
    db: Session, box: SecretBox, ctx: OrgContext, provider: str, model: str, key: str, *, new: bool
) -> bool:
    """Insert the key, or replace the one there. Returns whether it replaced one."""
    org_id = ctx.org.id
    sealed = box.seal(key, str(org_id), provider)
    row = _find(db, org_id, provider)
    if row is None:
        if not new:  # only the model was changed, and the key has been removed meanwhile
            raise HTTPException(status.HTTP_409_CONFLICT, "This key was removed a moment ago")
        last = db.scalar(select(func.max(AiKey.position)).where(AiKey.org_id == org_id))
        try:
            with db.begin_nested():
                db.add(
                    AiKey(
                        org_id=org_id,
                        provider=provider,
                        model=model,
                        encrypted_key=sealed,
                        position=0 if last is None else last + 1,
                        created_by=ctx.user.id,
                    )
                )
            return False
        except IntegrityError:  # another admin saved one at the same moment: replace it
            row = _key_or_404(db, org_id, provider)
    row.model = model
    row.encrypted_key = sealed
    row.created_by = ctx.user.id
    row.updated_at = datetime.now(UTC)
    return True


@router.put("/orgs/{org_id}/ai/keys/{provider}", response_model=AiKeySavedOut)
def save_ai_key(
    provider: Provider,
    body: AiKeyIn,
    ctx: AdminCtx,
    db: DbSession,
    settings: Config,
    sessions: Factory,
) -> AiKeySavedOut:
    """Add or replace the workspace's key for a provider, or (without `api_key`) change only its
    model. The key is tried first; one that doesn't work is refused and nothing changes."""
    box = secret_box(settings)
    if box is None:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "This server can't store keys yet: SECRETS_ENCRYPTION_KEY is not set (docs/AI.md).",
        )
    stored = _find(db, ctx.org.id, provider)
    if body.api_key is not None:
        key = body.api_key.get_secret_value()
    elif stored is None:
        raise HTTPException(422, "Enter an API key")
    else:
        try:
            key = open_key(settings, stored)
        except LLMKeyUnreadable as exc:
            raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(exc)) from exc
    model = body.model or (stored.model if stored else default_model(settings, provider))
    if not model:
        raise HTTPException(422, "Enter a model name")

    # Like the connection test, not counted against the workspace's daily limits.
    enforce_user_rate(
        db, ctx.user.id, "ai_test", settings.ai_test_rate_limit_per_minute, what="connection tests"
    )
    db.commit()  # don't hold a transaction open while the provider answers
    note = _check(settings, sessions, ctx, (provider, model, key))
    replaced = _store(db, box, ctx, provider, model, key, new=body.api_key is not None)
    _audit(
        db, ctx, "ai_key.saved", {"provider": provider, "model": model, "replaced": replaced}
    )
    db.commit()
    return AiKeySavedOut(provider=provider, model=model, note=note)


@router.post("/orgs/{org_id}/ai/keys/{provider}/main", status_code=status.HTTP_204_NO_CONTENT)
def use_ai_key_first(provider: Provider, ctx: AdminCtx, db: DbSession) -> Response:
    """Try this provider first; the others stay as fallbacks, in their order."""
    row = _key_or_404(db, ctx.org.id, provider)
    first = own_keys(db, ctx.org.id)[0]
    if first.id != row.id:
        row.position = first.position - 1
        _audit(db, ctx, "ai_key.made_main", {"provider": provider})
        db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/orgs/{org_id}/ai/keys/{provider}", status_code=status.HTTP_204_NO_CONTENT)
def remove_ai_key(provider: Provider, ctx: AdminCtx, db: DbSession) -> Response:
    db.delete(_key_or_404(db, ctx.org.id, provider))
    _audit(db, ctx, "ai_key.removed", {"provider": provider})
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
