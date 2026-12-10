"""A workspace's plan: what it allows, what it has used today, and upgrading, changing plan or
managing payment through Paddle (docs/BILLING.md).

Reading is open to every member. Starting a checkout, changing plan and opening Paddle's portal
need an admin or owner. Card details never pass through DevPilot.
"""

import logging
from functools import lru_cache
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status

from app.api.deps import AdminCtx, AnyMember, DbSession
from app.core.config import Settings, get_settings
from app.core.roles import Role, at_least
from app.db.models import Subscription
from app.schemas import (
    BillingOut,
    BillingUsageOut,
    CheckoutConfigOut,
    CheckoutIn,
    CheckoutOut,
    PlanLimitsOut,
    PlanOut,
    PortalOut,
)
from app.services.audit import record_audit
from app.services.billing.paddle import PaddleClient, PaddleError
from app.services.billing.plans import (
    PLANS,
    billing_on,
    current_plan,
    entitled,
    indexed_repo_count,
    limits_for,
    member_count,
    price_id,
)
from app.services.limits import DAY, current_count

logger = logging.getLogger(__name__)
router = APIRouter(tags=["billing"])


@lru_cache
def _client(api_key: str, environment: str) -> PaddleClient:
    return PaddleClient(api_key, environment)


def get_paddle_client(
    settings: Annotated[Settings, Depends(get_settings)],
) -> PaddleClient | None:
    """None when billing isn't set up (no Paddle API key). Tests replace this dependency."""
    if not billing_on(settings) or settings.paddle_api_key is None:
        return None
    return _client(settings.paddle_api_key.get_secret_value(), settings.paddle_environment)


PaddleDep = Annotated[PaddleClient | None, Depends(get_paddle_client)]
SettingsDep = Annotated[Settings, Depends(get_settings)]


def _require_paddle(paddle: PaddleClient | None) -> PaddleClient:
    if paddle is None:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Billing is not set up")
    return paddle


def _paddle_failed(exc: PaddleError) -> HTTPException:
    logger.warning("Paddle call failed: %s", exc)
    return HTTPException(
        status.HTTP_502_BAD_GATEWAY,
        "The payment provider could not complete that. Nothing was charged; try again shortly.",
    )


def _limits_out(settings: Settings, plan: str) -> PlanLimitsOut:
    limits = limits_for(settings, plan)  # type: ignore[arg-type]
    return PlanLimitsOut(
        members=limits.members,
        repos=limits.repos,
        daily_tokens=limits.daily_tokens,
        daily_requests=limits.daily_requests,
    )


@router.get("/orgs/{org_id}/billing", response_model=BillingOut)
def get_billing(ctx: AnyMember, db: DbSession, settings: SettingsDep) -> BillingOut:
    org_id = ctx.org.id
    on = billing_on(settings)
    sub = db.get(Subscription, org_id)
    plan = current_plan(db, org_id)
    paid = entitled(sub)
    checkout = None
    if on and settings.paddle_client_token:
        checkout = CheckoutConfigOut(
            environment=settings.paddle_environment, client_token=settings.paddle_client_token
        )
    return BillingOut(
        enabled=on,
        plan=plan if on else "free",
        status=sub.status if sub is not None else None,
        interval=sub.interval if paid and sub is not None else None,
        renews_at=sub.current_period_ends_at if paid and sub is not None else None,
        cancel_at=sub.cancel_at if paid and sub is not None else None,
        limits=_limits_out(settings, plan) if on else None,
        usage=BillingUsageOut(
            members=member_count(db, org_id),
            repos=indexed_repo_count(db, org_id),
            tokens_today=current_count(db, f"org:{org_id}:ai-tokens", DAY),
            requests_today=current_count(db, f"org:{org_id}:ai-requests", DAY),
        ),
        plans=[
            PlanOut(
                name=name,
                price_label=getattr(settings, f"plan_{name}_price_label"),
                limits=_limits_out(settings, name),
                available=name == "free"
                or bool(price_id(settings, name, "month") or price_id(settings, name, "year")),
            )
            for name in PLANS
        ],
        checkout=checkout,
        can_manage=at_least(ctx.role, Role.admin),
    )


@router.post("/orgs/{org_id}/billing/checkout", response_model=CheckoutOut)
def start_checkout(
    body: CheckoutIn, ctx: AdminCtx, db: DbSession, settings: SettingsDep, paddle: PaddleDep
) -> CheckoutOut:
    """Create a Paddle checkout for this workspace. The browser opens it with Paddle.js; the
    subscription is stored when Paddle's webhook confirms the payment, not here."""
    client = _require_paddle(paddle)
    price = price_id(settings, body.plan, body.interval)
    if price is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "That plan can't be bought yet")
    sub = db.get(Subscription, ctx.org.id)
    if entitled(sub):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "This workspace already has a subscription. Change its plan instead.",
        )
    try:
        transaction_id = client.create_checkout(
            price_id=price, org_id=ctx.org.id, customer_id=sub.customer_id if sub else None
        )
    except PaddleError as exc:
        raise _paddle_failed(exc) from None
    record_audit(
        db,
        org_id=ctx.org.id,
        actor_id=ctx.user.id,
        action="billing.checkout_started",
        target_type="plan",
        target_id=body.plan,
        details={"plan": body.plan, "interval": body.interval},
    )
    db.commit()
    return CheckoutOut(transaction_id=transaction_id)


@router.post("/orgs/{org_id}/billing/plan", status_code=status.HTTP_202_ACCEPTED)
def change_plan(
    body: CheckoutIn, ctx: AdminCtx, db: DbSession, settings: SettingsDep, paddle: PaddleDep
) -> dict[str, str]:
    """Move the subscription to another plan or interval, prorated. Paddle charges or credits the
    difference now; its webhook then updates the stored plan."""
    client = _require_paddle(paddle)
    price = price_id(settings, body.plan, body.interval)
    if price is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "That plan can't be bought yet")
    sub = db.get(Subscription, ctx.org.id)
    if sub is None or not entitled(sub):
        raise HTTPException(status.HTTP_409_CONFLICT, "This workspace has no subscription yet")
    if sub.status == "past_due":
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "The last payment failed. Update the payment method under Manage billing first.",
        )
    if (sub.plan, sub.interval) == (body.plan, body.interval):
        raise HTTPException(status.HTTP_409_CONFLICT, "The workspace is already on that plan")
    try:
        client.change_price(sub.subscription_id, price)
    except PaddleError as exc:
        raise _paddle_failed(exc) from None
    record_audit(
        db,
        org_id=ctx.org.id,
        actor_id=ctx.user.id,
        action="billing.plan_change_requested",
        target_type="subscription",
        target_id=sub.subscription_id,
        details={"from": f"{sub.plan}/{sub.interval}", "to": f"{body.plan}/{body.interval}"},
    )
    db.commit()
    return {"status": "requested"}


@router.post("/orgs/{org_id}/billing/portal", response_model=PortalOut)
def open_portal(ctx: AdminCtx, db: DbSession, paddle: PaddleDep) -> PortalOut:
    """A short-lived link to Paddle's portal: payment method, invoices, cancelling."""
    client = _require_paddle(paddle)
    sub = db.get(Subscription, ctx.org.id)
    if sub is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "This workspace has never subscribed")
    try:
        url = client.portal_url(sub.customer_id, sub.subscription_id)
    except PaddleError as exc:
        raise _paddle_failed(exc) from None
    return PortalOut(url=url)
