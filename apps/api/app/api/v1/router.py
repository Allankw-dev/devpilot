from fastapi import APIRouter

from app.api.v1 import (
    account,
    ai,
    ai_keys,
    analytics,
    ask,
    audit,
    billing,
    ci,
    conversations,
    dashboard,
    docgen,
    github,
    graph,
    health,
    indexing,
    invitations,
    issues,
    me,
    orgs,
    repos,
    reviews,
    tasks,
    teams,
    testgen,
    webhooks,
)

api_router = APIRouter()
api_router.include_router(health.router)
api_router.include_router(me.router)
api_router.include_router(account.router)
api_router.include_router(orgs.router)
api_router.include_router(teams.router)
api_router.include_router(invitations.router)
api_router.include_router(ai.router)
api_router.include_router(ai_keys.router)
api_router.include_router(audit.router)
api_router.include_router(billing.router)
api_router.include_router(ask.router)
api_router.include_router(github.router)
api_router.include_router(indexing.router)
api_router.include_router(graph.router)
api_router.include_router(reviews.router)
api_router.include_router(ci.router)
api_router.include_router(conversations.router)
api_router.include_router(analytics.router)
api_router.include_router(issues.router)
api_router.include_router(testgen.router)
api_router.include_router(docgen.router)
api_router.include_router(tasks.router)
api_router.include_router(dashboard.router)
api_router.include_router(repos.router)
api_router.include_router(webhooks.router)
