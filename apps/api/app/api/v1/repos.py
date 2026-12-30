import uuid
from typing import Annotated, Any
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import ColumnElement, Select, case, func, select
from sqlalchemy.orm import Session

from app.api.deps import (
    AnyMember,
    DbSession,
    MemberCtx,
    PageSize,
    PageStart,
    get_github_client,
)
from app.api.github_http import github_http_error
from app.api.v1.indexing import index_out
from app.db.models import (
    Commit,
    GithubInstallation,
    Issue,
    PullRequest,
    Repository,
    RepositoryIndex,
    WorkflowRun,
)
from app.schemas import (
    SINGLE_LINE,
    CiSummary,
    CommitOut,
    OverviewOut,
    RepoFileOut,
    RepoOut,
    RepoTreeOut,
    TreeEntryOut,
)
from app.services.github.browse import (
    BadPath,
    BadRef,
    check_path,
    check_ref,
    read_file,
    read_tree,
)
from app.services.github.client import GitHubClient, GitHubError

router = APIRouter(tags=["repositories"])


def _repos(org_id: uuid.UUID) -> Select[Repository]:
    return (
        select(Repository)
        .join(GithubInstallation, GithubInstallation.id == Repository.installation_id)
        .where(GithubInstallation.org_id == org_id)
        .order_by(
            Repository.pushed_at.desc().nulls_last(), Repository.full_name, Repository.id
        )
    )


def _open_counts(
    db: Session, model: type[PullRequest] | type[Issue], ids: list[uuid.UUID]
) -> dict[Any, int]:
    if not ids:
        return {}
    rows = db.execute(
        select(model.repo_id, func.count())
        .where(model.repo_id.in_(ids), model.state == "open")
        .group_by(model.repo_id)
    ).all()
    return {repo_id: count for repo_id, count in rows}


def _ci_state(status: str | None, conclusion: str | None) -> str:
    if status != "completed":
        return "running"
    if conclusion == "success":
        return "passing"
    if conclusion in ("failure", "timed_out", "startup_failure"):
        return "failing"
    return "other"


def _latest_ci(db: Session, ids: list[uuid.UUID]) -> dict[Any, str]:
    """Latest workflow run per repo, preferring runs on the default branch."""
    if not ids:
        return {}
    rank = func.row_number().over(
        partition_by=WorkflowRun.repo_id,
        order_by=[
            case((WorkflowRun.head_branch == Repository.default_branch, 0), else_=1),
            WorkflowRun.gh_created_at.desc(),
        ],
    )
    ranked = (
        select(WorkflowRun.repo_id, WorkflowRun.status, WorkflowRun.conclusion, rank.label("rn"))
        .join(Repository, Repository.id == WorkflowRun.repo_id)
        .where(WorkflowRun.repo_id.in_(ids))
        .subquery()
    )
    repo: ColumnElement[uuid.UUID] = ranked.c.repo_id
    status: ColumnElement[str] = ranked.c.status
    conclusion: ColumnElement[str | None] = ranked.c.conclusion
    rows = db.execute(select(repo, status, conclusion).where(ranked.c.rn == 1)).all()
    return {repo_id: _ci_state(st, concl) for repo_id, st, concl in rows}


@router.get("/orgs/{org_id}/repos", response_model=list[RepoOut])
def list_repos(
    ctx: AnyMember, db: DbSession, limit: PageSize = 100, offset: PageStart = 0
) -> list[RepoOut]:
    """Repositories, most recently pushed first."""
    repos = list(db.scalars(_repos(ctx.org.id).limit(limit).offset(offset)))
    ids = [r.id for r in repos]
    prs, issues, ci = (
        _open_counts(db, PullRequest, ids),
        _open_counts(db, Issue, ids),
        _latest_ci(db, ids),
    )
    indexes: dict[Any, RepositoryIndex] = {}
    if ids:
        found = db.scalars(select(RepositoryIndex).where(RepositoryIndex.repo_id.in_(ids)))
        indexes = {row.repo_id: row for row in found}
    last_commit: dict[Any, Any] = {}
    if ids:
        rows = db.execute(
            select(Commit.repo_id, func.max(Commit.committed_at))
            .where(Commit.repo_id.in_(ids))
            .group_by(Commit.repo_id)
        ).all()
        last_commit = {row[0]: row[1] for row in rows}
    return [
        RepoOut(
            id=r.id,
            full_name=r.full_name,
            owner=r.owner_login,
            description=r.description,
            private=r.private,
            archived=r.archived,
            language=r.language,
            default_branch=r.default_branch,
            html_url=r.html_url,
            pushed_at=r.pushed_at,
            open_pull_requests=prs.get(r.id, 0),
            open_issues=issues.get(r.id, 0),
            last_commit_at=last_commit.get(r.id),
            ci=ci.get(r.id, "none"),
            index=index_out(indexes.get(r.id)),
            auto_review=r.auto_review,
            brief_comments=r.brief_comments,
        )
        for r in repos
    ]


@router.get("/orgs/{org_id}/overview", response_model=OverviewOut)
def overview(ctx: AnyMember, db: DbSession) -> OverviewOut:
    repos = list(db.scalars(_repos(ctx.org.id)))
    ids = [r.id for r in repos]
    ci_states = list(_latest_ci(db, ids).values())

    commits: list[CommitOut] = []
    if ids:
        rows = db.execute(
            select(Commit, Repository.full_name)
            .join(Repository, Repository.id == Commit.repo_id)
            .where(Commit.repo_id.in_(ids))
            .order_by(Commit.committed_at.desc().nulls_last())
            .limit(10)
        ).all()
        commits = [
            CommitOut(
                sha=c.sha,
                message=c.message_headline,
                author=c.author_login or c.author_name,
                repository=full_name,
                committed_at=c.committed_at,
                url=c.html_url,
            )
            for c, full_name in rows
        ]

    return OverviewOut(
        repositories=len(repos),
        open_pull_requests=sum(_open_counts(db, PullRequest, ids).values()),
        open_issues=sum(_open_counts(db, Issue, ids).values()),
        ci=CiSummary(
            passing=ci_states.count("passing"),
            failing=ci_states.count("failing"),
            running=ci_states.count("running"),
            other=ci_states.count("other"),
            none=len(ids) - len(ci_states),
        ),
        recent_commits=commits,
    )


@router.get("/orgs/{org_id}/repos/{repo_id}/commits", response_model=list[CommitOut])
def repo_commits(
    repo_id: uuid.UUID,
    ctx: AnyMember,
    db: DbSession,
    limit: Annotated[int, Query(ge=1, le=100)] = 30,
    offset: Annotated[int, Query(ge=0, le=100_000)] = 0,
) -> list[CommitOut]:
    """The stored commits of one repository, newest first."""
    repo = db.scalar(
        select(Repository)
        .join(GithubInstallation, GithubInstallation.id == Repository.installation_id)
        .where(Repository.id == repo_id, GithubInstallation.org_id == ctx.org.id)
    )
    if repo is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Repository not found")
    rows = db.scalars(
        select(Commit)
        .where(Commit.repo_id == repo.id)
        .order_by(Commit.committed_at.desc().nulls_last(), Commit.sha)
        .limit(limit)
        .offset(offset)
    )
    return [
        CommitOut(
            sha=c.sha,
            message=c.message_headline,
            author=c.author_login or c.author_name,
            repository=repo.full_name,
            committed_at=c.committed_at,
            url=c.html_url,
        )
        for c in rows
    ]


# ---------- file browser (read live from GitHub, never stored) ----------

GitHub = Annotated[GitHubClient, Depends(get_github_client)]


def _browsable(db: Session, org_id: uuid.UUID, repo_id: uuid.UUID) -> tuple[Repository, int]:
    """The repository and its GitHub installation id, if this organization has it and the
    installation can be read."""
    row = db.execute(
        select(Repository, GithubInstallation)
        .join(GithubInstallation, GithubInstallation.id == Repository.installation_id)
        .where(Repository.id == repo_id, GithubInstallation.org_id == org_id)
    ).first()
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Repository not found")
    repo, installation = row[0], row[1]
    if installation.suspended_at is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "The GitHub installation is suspended.")
    return repo, installation.installation_id


@router.get("/orgs/{org_id}/repos/{repo_id}/tree", response_model=RepoTreeOut)
def get_tree(
    repo_id: uuid.UUID,
    ctx: MemberCtx,
    db: DbSession,
    github: GitHub,
    ref: Annotated[str | None, Query(pattern=SINGLE_LINE, max_length=100)] = None,
) -> RepoTreeOut:
    """Every file and folder at the default branch (or one commit). Members and above, like
    code search."""
    repo, iid = _browsable(db, ctx.org.id, repo_id)
    try:
        chosen = check_ref(ref, repo.default_branch)
        tree = read_tree(github, iid, repo.full_name, chosen)
    except BadRef as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc
    except GitHubError as exc:
        raise github_http_error(exc, "GitHub has no such branch or commit") from exc
    return RepoTreeOut(
        ref=tree.ref,
        default_branch=repo.default_branch,
        entries=[
            TreeEntryOut(path=e.path, type=e.type, size=e.size, secret=e.secret)
            for e in tree.entries
        ],
        truncated=tree.truncated,
    )


@router.get("/orgs/{org_id}/repos/{repo_id}/file", response_model=RepoFileOut)
def get_file(
    repo_id: uuid.UUID,
    ctx: MemberCtx,
    db: DbSession,
    github: GitHub,
    path: Annotated[str, Query(pattern=SINGLE_LINE, min_length=1, max_length=1000)],
    ref: Annotated[str | None, Query(pattern=SINGLE_LINE, max_length=100)] = None,
) -> RepoFileOut:
    """One file as text. Files named like credential stores are never read; credential-looking
    lines in other files are withheld; binary and very large files aren't shown."""
    repo, iid = _browsable(db, ctx.org.id, repo_id)
    try:
        chosen = check_ref(ref, repo.default_branch)
        clean = check_path(path)
        view = read_file(github, iid, repo.full_name, clean, chosen)
    except (BadRef, BadPath) as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc
    except GitHubError as exc:
        raise github_http_error(exc, "GitHub has no such file at that branch or commit") from exc
    return RepoFileOut(
        path=view.path,
        ref=view.ref,
        size=view.size,
        language=view.language,
        content=view.content,
        not_shown=view.not_shown,
        withheld_lines=view.withheld_lines,
        truncated=view.truncated,
        lines=view.lines,
        html_url=f"{repo.html_url}/blob/{quote(view.ref, safe='')}/{quote(view.path, safe='/')}",
    )
