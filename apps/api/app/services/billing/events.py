"""Applying Paddle subscription events to the stored subscription.

Paddle may deliver events more than once and out of order. Repeats are dropped by event id
before this runs (webhook route); here an event older than the one last applied to the same
subscription is ignored, so a late "past_due" can't undo a newer "active".
"""

import logging
import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.db.models import Organization, Subscription
from app.services.audit import record_audit
from app.services.billing.plans import ENTITLED_STATUSES, plan_for_price

logger = logging.getLogger(__name__)

SUBSCRIPTION_EVENTS = frozenset(
    {
        "subscription.created",
        "subscription.updated",
        "subscription.activated",
        "subscription.canceled",
        "subscription.past_due",
        "subscription.paused",
        "subscription.resumed",
        "subscription.trialing",
    }
)
KNOWN_STATUSES = frozenset({"active", "trialing", "past_due", "paused", "canceled"})


def _time(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=UTC)


def _str(value: Any, limit: int) -> str | None:
    return value[:limit] if isinstance(value, str) and value else None


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


def apply_event(db: Session, settings: Settings, payload: dict[str, Any]) -> str:
    """Apply one verified event. Returns what happened, for the log and the response. Never
    raises for content it doesn't understand: Paddle would only retry the same event."""
    event_type = payload.get("event_type")
    if event_type not in SUBSCRIPTION_EVENTS:
        return "ignored"
    data = payload.get("data")
    occurred_at = _time(payload.get("occurred_at"))
    if not isinstance(data, dict) or occurred_at is None:
        return "unreadable"

    subscription_id = _str(data.get("id"), 64)
    customer_id = _str(data.get("customer_id"), 64)
    state = data.get("status")
    raw_custom = data.get("custom_data")
    custom: dict[str, Any] = raw_custom if isinstance(raw_custom, dict) else {}
    try:
        org_id = uuid.UUID(str(custom.get("org_id")))
    except ValueError:
        org_id = None
    if not subscription_id or not customer_id or state not in KNOWN_STATUSES or org_id is None:
        logger.warning("Paddle %s without what DevPilot needs; ignored", event_type)
        return "unreadable"

    items = data.get("items")
    price = None
    if isinstance(items, list) and items and isinstance(items[0], dict):
        price_obj = items[0].get("price")
        price = price_obj.get("id") if isinstance(price_obj, dict) else None
    match = plan_for_price(settings, price) if isinstance(price, str) else None
    if match is None:
        logger.warning("Paddle %s for a price that is not configured; ignored", event_type)
        return "unknown_price"
    plan, interval = match

    if db.get(Organization, org_id) is None:
        return "unknown_workspace"  # deleted since the checkout

    row = db.execute(
        select(Subscription).where(Subscription.org_id == org_id).with_for_update()
    ).scalar_one_or_none()
    if row is not None and row.subscription_id == subscription_id:
        if _aware(row.event_at) >= occurred_at:
            return "stale"
    elif row is not None and row.status in ENTITLED_STATUSES and state not in ENTITLED_STATUSES:
        # Another subscription of this workspace ended (e.g. a second checkout that was then
        # cancelled). It must not take away the plan the current one pays for.
        return "other_subscription"

    period = data.get("current_billing_period")
    period_end = _time(period.get("ends_at")) if isinstance(period, dict) else None
    scheduled = data.get("scheduled_change")
    cancel_at = (
        _time(scheduled.get("effective_at"))
        if isinstance(scheduled, dict) and scheduled.get("action") == "cancel"
        else None
    )

    before = (row.plan, row.status) if row is not None else ("free", "none")
    if row is None:
        row = Subscription(org_id=org_id, provider="paddle")
        db.add(row)
    row.subscription_id = subscription_id
    row.customer_id = customer_id
    row.plan = plan
    row.interval = interval
    row.status = state
    row.current_period_ends_at = period_end
    row.cancel_at = cancel_at
    row.event_at = occurred_at
    row.updated_at = datetime.now(UTC)

    if before != (plan, state):
        record_audit(
            db,
            org_id=org_id,
            actor_id=None,  # Paddle, after the customer paid, changed or cancelled
            action="billing.subscription_changed",
            target_type="subscription",
            target_id=subscription_id,
            details={"plan": plan, "status": state, "previous_plan": before[0],
                     "previous_status": before[1]},
        )
    return "applied"
