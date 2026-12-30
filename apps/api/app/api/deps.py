import uuid
from collections.abc import Callable
from dataclasses import dataclass
from functools import lru_cache
from typing import Annotated

from fastapi import BackgroundTasks, Depends, HTTPException, Query, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings, get_settings
from app.core.roles import Role, at_least
from app.core.secrets import secret_box
from app.core.security import AuthError, AuthUnavailable, TokenVerifier, get_token_verifier
from app.db.models import Membership, Organization, User
from app.db.session import get_db, get_session_factory
from app.db.tenancy import set_org, set_user
from app.jobs.dispatch import Jobs
from app.services.github.client import GitHubClient
from app.services.indexing.retrieval import Retriever, search_hits
from app.services.limits import enforce_api_rate
from app.services.llm.errors import LLMNotConfigured, LLMNoWorkspaceKey
from app.services.llm.service import LLMService
from app.services.llm.workspace import LLMGetter, ai_setup, workspace_llm, workspace_llm_getter
from app.services.users import sync_user

bearer_scheme = HTTPBearer(auto_error=False)

DbSession = Annotated[Session, Depends(get_db)]

# Every list comes in pages (tests/test_list_limits.py checks each one).
PageSize = Annotated[int, Query(ge=1, le=100)]
PageStart = Annotated[int, Query(ge=0, le=100_000)]


def get_current_user(
    request: Request,
    creds: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
    verifier: Annotated[TokenVerifier, Depends(get_token_verifier)],
    db: DbSession,
    settings: Annotated[Settings, Depends(get_settings)],
) -> User:
    unauthorized = HTTPException(
        status.HTTP_401_UNAUTHORIZED,
        "Not authenticated",
        headers={"WWW-Authenticate": "Bearer"},
    )
    if creds is None:
        raise unauthorized
    try:
        claims = verifier.verify(creds.credentials)
    except AuthUnavailable as exc:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(exc)) from exc
    except AuthError as exc:
        unauthorized.detail = str(exc)
        raise unauthorized from exc
    user = sync_user(db, claims)
    set_user(db, user.id)
    # Counted per person, after the token checks out: a stranger can't use up someone's budget.
    enforce_api_rate(db, settings, user.id, request.method)
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


@dataclass
class OrgContext:
    org: Organization
    membership: Membership
    user: User

    @property
    def role(self) -> Role:
        return Role(self.membership.role)


def get_org_context(org_id: uuid.UUID, user: CurrentUser, db: DbSession) -> OrgContext:
    """Load the org and the caller's membership. Non-members get 404, so org ids don't leak."""
    row = db.execute(
        select(Organization, Membership)
        .join(Membership, Membership.org_id == Organization.id)
        .where(Organization.id == org_id, Membership.user_id == user.id)
    ).first()
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Organization not found")
    set_org(db, org_id)  # membership is verified: from here the database shows only this org
    return OrgContext(org=row[0], membership=row[1], user=user)


def require_role(minimum: Role) -> Callable[[OrgContext], OrgContext]:
    def dependency(ctx: Annotated[OrgContext, Depends(get_org_context)]) -> OrgContext:
        if not at_least(ctx.role, minimum):
            raise HTTPException(status.HTTP_403_FORBIDDEN, f"Requires {minimum.value} role")
        return ctx

    return dependency


AnyMember = Annotated[OrgContext, Depends(get_org_context)]
MemberCtx = Annotated[OrgContext, Depends(require_role(Role.member))]
AdminCtx = Annotated[OrgContext, Depends(require_role(Role.admin))]
OwnerCtx = Annotated[OrgContext, Depends(require_role(Role.owner))]


@lru_cache
def get_github_client() -> GitHubClient:
    return GitHubClient(get_settings())


def get_session_factory_dep() -> sessionmaker[Session]:
    return get_session_factory()


def get_llm(
    ctx: AnyMember,
    db: DbSession,
    settings: Annotated[Settings, Depends(get_settings)],
    factory: Annotated[sessionmaker[Session], Depends(get_session_factory_dep)],
) -> LLMService:
    """The AI service this workspace runs on (its own keys, else the server's), or a 503 saying
    what is missing."""
    try:
        return workspace_llm(db, settings, ctx.org.id, factory)
    except LLMNotConfigured as exc:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(exc)) from exc


def get_llm_getter(
    settings: Annotated[Settings, Depends(get_settings)],
    factory: Annotated[sessionmaker[Session], Depends(get_session_factory_dep)],
) -> LLMGetter:
    """Lets background work ask for its organization's AI service when it needs it (and fail
    then, with a clear message, if there is none). Tests replace this."""
    return workspace_llm_getter(settings, factory)


def require_ai(db: Session, settings: Settings, ctx: OrgContext) -> None:
    """Refuse work that would only fail later in the background because no AI is set up."""
    missing = ai_setup(db, settings, ctx.org.id).missing
    if not missing:
        return
    if secret_box(settings) is not None:
        detail = str(LLMNoWorkspaceKey())
    elif at_least(ctx.role, Role.admin):
        detail = "Missing settings: " + ", ".join(missing)
    else:
        detail = "AI isn't set up on the server yet. Ask an organization admin."
    raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, detail)


def get_jobs(
    background: BackgroundTasks,
    settings: Annotated[Settings, Depends(get_settings)],
    factory: Annotated[sessionmaker[Session], Depends(get_session_factory_dep)],
    github: Annotated[GitHubClient, Depends(get_github_client)],
    llm_getter: Annotated[LLMGetter, Depends(get_llm_getter)],
) -> Jobs:
    return Jobs(
        backend=settings.job_backend,
        background=background,
        factory=factory,
        github=github,
        get_llm=llm_getter,
        settings=settings,
    )


JobsDep = Annotated[Jobs, Depends(get_jobs)]


def get_retriever() -> Retriever:
    """How indexed code is found. Needs PostgreSQL with pgvector; tests replace this."""
    return search_hits
