import json
import logging
import uuid
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import delete
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker
from starlette.concurrency import run_in_threadpool

from app.api.deps import JobsDep, get_session_factory_dep
from app.core.config import Settings, get_settings
from app.db.models import PullRequest, Repository, WebhookDelivery
from app.jobs.dispatch import JobQueueUnavailable
from app.services.billing.events import apply_event as apply_billing_event
from app.services.billing.paddle import valid_signature as valid_paddle_signature
from app.services.github.webhooks import process_event, valid_signature
from app.services.review import auto as auto_review
from app.services.review.pipeline import abort_review

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/webhooks", tags=["webhooks"])

MAX_BODY_BYTES = 25 * 1024 * 1024  # GitHub's own payload cap


def _apply(
    factory: sessionmaker[Session],
    settings: Settings,
    delivery: str,
    event: str,
    payload: dict[str, Any],
    retention: timedelta,
) -> tuple[str, list[uuid.UUID], list[auto_review.Reserved]]:
    scheduled: list[uuid.UUID] = []
    reviews: list[auto_review.Reserved] = []
    # System mode on purpose: an event names a GitHub installation, not one of our organizations,
    # and finding which organization holds it means looking across all of them. The jobs it
    # schedules act for their own organization once they run (app.services.job_scope).
    with factory() as db:
        db.add(WebhookDelivery(delivery_id=delivery, event=event))
        try:
            db.flush()
        except IntegrityError:  # GitHub redelivered something we already handled
            db.rollback()
            return "duplicate", [], []

        def on_pull_request(
            org_id: uuid.UUID, repo: Repository, pr: PullRequest, action: str
        ) -> str:
            head = payload["pull_request"].get("head")
            sha = head.get("sha") if isinstance(head, dict) else None
            note, reserved = auto_review.consider(
                db,
                settings,
                org_id=org_id,
                repo=repo,
                pr=pr,
                action=action,
                head_sha=sha if isinstance(sha, str) else None,
            )
            if reserved is not None:
                reviews.append(reserved)
            return note

        outcome = process_event(db, event, payload, scheduled.append, on_pull_request)
        # Old ids can't be redelivered any more, so don't keep them forever.
        cutoff = datetime.now(UTC) - retention
        db.execute(delete(WebhookDelivery).where(WebhookDelivery.received_at < cutoff))
        db.commit()  # the delivery record and its effects commit together
    return outcome, scheduled, reviews


def _abort(factory: sessionmaker[Session], reserved: auto_review.Reserved, message: str) -> None:
    with factory() as db:
        abort_review(db, reserved.review_id, reserved.run_id, message)


@router.post("/github")
async def github_webhook(
    request: Request,
    jobs: JobsDep,
    settings: Annotated[Settings, Depends(get_settings)],
    factory: Annotated[sessionmaker[Session], Depends(get_session_factory_dep)],
) -> dict[str, str]:
    secret = (
        settings.github_webhook_secret.get_secret_value() if settings.github_webhook_secret else ""
    )
    if not secret:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Webhook secret is not configured")

    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > MAX_BODY_BYTES:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "Payload too large")
    body = await request.body()
    if len(body) > MAX_BODY_BYTES:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "Payload too large")

    # Nothing is parsed or stored until the signature over the raw bytes checks out.
    if not valid_signature(secret, body, request.headers.get("x-hub-signature-256")):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid signature")

    event = request.headers.get("x-github-event")
    delivery = request.headers.get("x-github-delivery")
    if not event or not delivery or len(delivery) > 64 or len(event) > 50:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Missing GitHub headers")
    try:
        payload = json.loads(body)
    except ValueError:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Body is not valid JSON") from None
    if not isinstance(payload, dict):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Unexpected payload")

    outcome, scheduled, reviews = await run_in_threadpool(
        _apply,
        factory,
        settings,
        delivery,
        event,
        payload,
        timedelta(days=settings.webhook_delivery_retention_days),
    )
    for installation_pk in scheduled:
        try:  # publishing may touch the network, so keep it off the event loop
            await run_in_threadpool(jobs.sync_installation, installation_pk, claim=None)
        except JobQueueUnavailable:
            # The event is already recorded; a missed sync is repaired by the next one.
            logger.error("Could not queue a sync after webhook delivery %s", delivery)
    for reserved in reviews:
        try:
            await run_in_threadpool(jobs.review_pull_request, reserved.review_id, reserved.run_id)
        except JobQueueUnavailable as exc:
            # Marked failed so it doesn't look queued forever; the next push or a click retries.
            await run_in_threadpool(_abort, factory, reserved, str(exc))
            logger.error("Could not queue an automatic review after webhook delivery %s", delivery)

    logger.info("github webhook event=%s delivery=%s outcome=%s", event, delivery, outcome)
    return {"status": outcome}


# ---------- Paddle (docs/BILLING.md) ----------

PADDLE_MAX_BODY_BYTES = 1024 * 1024  # subscription events are a few kilobytes


def _apply_paddle(
    factory: sessionmaker[Session],
    settings: Settings,
    payload: dict[str, Any],
    retention: timedelta,
) -> str:
    event_id = payload.get("event_id")
    event_type = payload.get("event_type")
    if not isinstance(event_id, str) or not event_id or len(event_id) > 50:
        return "unreadable"
    # System mode, as for GitHub: the event names a workspace only inside its data, and the
    # subscription row is found from it. The event id goes in the same table as GitHub's delivery
    # ids, prefixed, so a redelivered event is applied once.
    with factory() as db:
        db.add(
            WebhookDelivery(
                delivery_id=f"paddle:{event_id}", event=str(event_type or "unknown")[:50]
            )
        )
        try:
            db.flush()
        except IntegrityError:
            db.rollback()
            return "duplicate"
        outcome = apply_billing_event(db, settings, payload)
        cutoff = datetime.now(UTC) - retention
        db.execute(delete(WebhookDelivery).where(WebhookDelivery.received_at < cutoff))
        db.commit()  # the event id and its effect commit together
    return outcome


@router.post("/paddle")
async def paddle_webhook(
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
    factory: Annotated[sessionmaker[Session], Depends(get_session_factory_dep)],
) -> dict[str, str]:
    secret = (
        settings.paddle_webhook_secret.get_secret_value() if settings.paddle_webhook_secret else ""
    )
    if settings.billing_provider != "paddle" or not secret:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Billing is not set up")

    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > PADDLE_MAX_BODY_BYTES:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "Payload too large")
    body = await request.body()
    if len(body) > PADDLE_MAX_BODY_BYTES:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "Payload too large")

    # Nothing is parsed or stored until the signature over the raw bytes checks out.
    if not valid_paddle_signature(
        secret,
        body,
        request.headers.get("paddle-signature"),
        tolerance_seconds=settings.paddle_webhook_tolerance_seconds,
    ):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid signature")
    try:
        payload = json.loads(body)
    except ValueError:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Body is not JSON") from None
    if not isinstance(payload, dict):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Body is not a JSON object")

    retention = timedelta(days=settings.webhook_delivery_retention_days)
    outcome = await run_in_threadpool(_apply_paddle, factory, settings, payload, retention)
    logger.info("Paddle event %s: %s", str(payload.get("event_type"))[:50], outcome)
    return {"status": outcome}
