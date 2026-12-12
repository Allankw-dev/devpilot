import logging
import uuid
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import AdminCtx, AnyMember, DbSession, JobsDep, MemberCtx, get_github_client
from app.api.github_http import github_http_error
from app.api.v1.indexing import _repo_in_org
from app.core.config import Settings, get_settings
from app.core.roles import Role, at_least
from app.db.models import (
    GithubInstallation,
    PullRequest,
    PullRequestReview,
    Repository,
    RepositoryIndex,
    ReviewFinding,
)
from app.jobs.dispatch import JobQueueUnavailable
from app.schemas import (
    SINGLE_LINE,
    AutoReviewOut,
    AutoReviewSet,
    BriefCommentOut,
    BriefCommentPost,
    BriefCommentPreview,
    BriefCommentsOut,
    BriefCommentsSet,
    BriefFileOut,
    ChangedFileOut,
    DiffHunkOut,
    DiffLineOut,
    FileImpactOut,
    FindingOut,
    FindingUpdate,
    GraphImpactFile,
    MergeBriefOut,
    PullRequestFilesOut,
    PullRequestImpactOut,
    PullRequestOut,
    ReviewBriefOut,
    ReviewOut,
    ReviewStart,
)
from app.services.audit import record_audit
from app.services.github.client import GitHubClient, GitHubError
from app.services.indexing.graph import load_graph
from app.services.job_control import cancel_job
from app.services.limits import enforce_org_daily, enforce_user_rate
from app.services.review.brief import BriefFinding, MergeBrief, merge_brief
from app.services.review.brief_comment import (
    BriefCommentRefused,
    BriefFacts,
    comment_url,
    digest,
    post_brief,
    refusal,
    render,
)
from app.services.review.files import MAX_FILE_PAGES, changed_files
from app.services.review.impact import ChangedPath, pull_request_impact
from app.services.review.pipeline import (
    abort_review,
    is_current,
    latest_review,
    request_review,
)
from app.services.review.review import SEVERITY_RANK

logger = logging.getLogger(__name__)
router = APIRouter(tags=["reviews"])

Config = Annotated[Settings, Depends(get_settings)]
SERIOUS = ("critical", "high")


# ---------- helpers ----------


def _pr_in_org(db: Session, org_id: uuid.UUID, pr_id: uuid.UUID) -> PullRequest:
    """A pull request, but only if its repository belongs to this organization (else 404)."""
    pr = db.scalar(
        select(PullRequest)
        .join(Repository, Repository.id == PullRequest.repo_id)
        .join(GithubInstallation, GithubInstallation.id == Repository.installation_id)
        .where(PullRequest.id == pr_id, GithubInstallation.org_id == org_id)
    )
    if pr is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Pull request not found")
    return pr


def _stale(review: PullRequestReview, pr: PullRequest) -> bool:
    return review.status == "ready" and not is_current(review, pr)


def _finding_out(f: ReviewFinding) -> FindingOut:
    return FindingOut(
        id=f.id,
        file=f.file_path,
        start_line=f.start_line,
        end_line=f.end_line,
        category=f.category,
        severity=f.severity,
        confidence=f.confidence,
        title=f.title,
        explanation=f.explanation,
        suggestion=f.suggestion,
        origin=f.origin,
        status=f.status,
    )


def _review_out(db: Session, review: PullRequestReview, pr: PullRequest) -> ReviewOut:
    findings = db.scalars(select(ReviewFinding).where(ReviewFinding.review_id == review.id)).all()
    ordered = sorted(findings, key=lambda f: (SEVERITY_RANK[f.severity], f.file_path, f.start_line))
    return ReviewOut(
        id=review.id,
        pull_request_id=pr.id,
        status=review.status,
        risk=review.risk,
        summary=review.summary,
        notes=review.notes,
        head_sha=review.head_sha,
        model=review.model,
        files_total=review.files_total or 0,
        files_reviewed=review.files_reviewed or 0,
        input_tokens=review.input_tokens or 0,
        output_tokens=review.output_tokens or 0,
        queued_at=review.queued_at,
        finished_at=review.finished_at,
        error=review.error,
        stale=_stale(review, pr),
        automatic=review.automatic,
        findings=[_finding_out(f) for f in ordered],
    )


# ---------- routes ----------


def _pull_request_rows(db: Session, rows: list[tuple[PullRequest, str]]) -> list[PullRequestOut]:
    """Pull requests with a summary of their newest AI review."""
    ids = [pr.id for pr, _ in rows]

    newest: dict[uuid.UUID, PullRequestReview] = {}
    counts: dict[uuid.UUID, tuple[int, int]] = {}
    if ids:
        for review in db.scalars(
            select(PullRequestReview)
            .where(PullRequestReview.pr_id.in_(ids))
            .order_by(PullRequestReview.queued_at.desc())
        ):
            newest.setdefault(review.pr_id, review)
        review_ids = [r.id for r in newest.values()]
        if review_ids:
            for review_id, severity, n in db.execute(
                select(ReviewFinding.review_id, ReviewFinding.severity, func.count())
                .where(ReviewFinding.review_id.in_(review_ids), ReviewFinding.status == "open")
                .group_by(ReviewFinding.review_id, ReviewFinding.severity)
            ):
                total, serious = counts.get(review_id, (0, 0))
                counts[review_id] = (total + n, serious + (n if severity in SERIOUS else 0))

    out: list[PullRequestOut] = []
    for pr, full_name in rows:
        found = newest.get(pr.id)
        brief = None
        if found is not None:
            total, serious = counts.get(found.id, (0, 0))
            brief = ReviewBriefOut(
                id=found.id,
                status=found.status,
                risk=found.risk,
                open_findings=total,
                serious_findings=serious,
                finished_at=found.finished_at,
                stale=_stale(found, pr),
                error=found.error,
                automatic=found.automatic,
            )
        out.append(
            PullRequestOut(
                id=pr.id,
                repository_id=pr.repo_id,
                repository=full_name,
                number=pr.number,
                title=pr.title,
                state=pr.state,
                draft=pr.draft,
                merged=pr.merged,
                author=pr.author_login,
                html_url=pr.html_url,
                updated_at=pr.gh_updated_at,
                review=brief,
            )
        )
    return out


@router.get("/orgs/{org_id}/pull-requests", response_model=list[PullRequestOut])
def list_pull_requests(
    ctx: AnyMember,
    db: DbSession,
    state: Literal["open", "all"] = "open",
    repo_id: uuid.UUID | None = None,
    q: Annotated[str | None, Query(pattern=SINGLE_LINE, max_length=100)] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0, le=100_000)] = 0,
) -> list[PullRequestOut]:
    """Pull requests, most recently updated first. `q` matches the title."""
    stmt = (
        select(PullRequest, Repository.full_name)
        .join(Repository, Repository.id == PullRequest.repo_id)
        .join(GithubInstallation, GithubInstallation.id == Repository.installation_id)
        .where(GithubInstallation.org_id == ctx.org.id)
        .order_by(PullRequest.gh_updated_at.desc().nulls_last(), PullRequest.number.desc())
        .limit(limit)
        .offset(offset)
    )
    if state == "open":
        stmt = stmt.where(PullRequest.state == "open")
    if repo_id is not None:
        stmt = stmt.where(PullRequest.repo_id == repo_id)
    if q and q.strip():
        needle = q.strip().lower()
        stmt = stmt.where(func.lower(PullRequest.title).contains(needle, autoescape=True))
    return _pull_request_rows(db, [(pr, name) for pr, name in db.execute(stmt).all()])


@router.get("/orgs/{org_id}/pull-requests/{pr_id}", response_model=PullRequestOut)
def get_pull_request(pr_id: uuid.UUID, ctx: AnyMember, db: DbSession) -> PullRequestOut:
    pr = _pr_in_org(db, ctx.org.id, pr_id)
    repo = db.get(Repository, pr.repo_id)
    assert repo is not None  # the foreign key guarantees it
    return _pull_request_rows(db, [(pr, repo.full_name)])[0]


def _connected(db: Session, pr: PullRequest) -> tuple[Repository, GithubInstallation]:
    """Where the pull request lives on GitHub, if we may talk to GitHub about it."""
    repo = db.get(Repository, pr.repo_id)
    installation = db.get(GithubInstallation, repo.installation_id) if repo else None
    if repo is None or installation is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Pull request not found")
    if installation.suspended_at is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "The GitHub installation is suspended.")
    return repo, installation


def _files_from_github(
    db: Session, github: GitHubClient, pr: PullRequest
) -> tuple[list[dict[str, Any]], bool]:
    """The pull request's changed files as GitHub lists them, and whether that is all of them."""
    repo, installation = _connected(db, pr)
    try:
        raw, complete = github.installation_paginate(
            installation.installation_id,
            f"/repos/{repo.full_name}/pulls/{pr.number}/files",
            max_pages=MAX_FILE_PAGES,
        )
    except GitHubError as exc:
        raise github_http_error(exc, "GitHub no longer shows this pull request") from exc
    return [f for f in raw if isinstance(f, dict)], complete


def _changed_paths(raw: list[dict[str, Any]]) -> list[ChangedPath]:
    return [
        ChangedPath(
            path=str(f["filename"]),
            status=str(f.get("status") or "modified"),
            previous_path=str(f["previous_filename"]) if f.get("previous_filename") else None,
        )
        for f in raw
        if f.get("filename")
    ]


@router.get("/orgs/{org_id}/pull-requests/{pr_id}/files", response_model=PullRequestFilesOut)
def get_changed_files(
    pr_id: uuid.UUID,
    ctx: AnyMember,
    db: DbSession,
    github: Annotated[GitHubClient, Depends(get_github_client)],
) -> PullRequestFilesOut:
    """The pull request's changed files and their diffs, read from GitHub now (nothing is
    stored or written). Credential-looking lines are withheld; very large changes are capped."""
    pr = _pr_in_org(db, ctx.org.id, pr_id)
    raw, complete = _files_from_github(db, github, pr)
    found = changed_files(raw, complete=complete)
    return PullRequestFilesOut(
        files=[
            ChangedFileOut(
                path=f.path,
                status=f.status,
                previous_path=f.previous_path,
                additions=f.additions,
                deletions=f.deletions,
                patch_available=f.patch_available,
                truncated=f.truncated,
                omitted=f.omitted,
                hunks=[
                    DiffHunkOut(
                        header=h.header,
                        lines=[
                            DiffLineOut(
                                kind=ln.kind, old_no=ln.old_no, new_no=ln.new_no, text=ln.text
                            )
                            for ln in h.lines
                        ],
                    )
                    for h in f.hunks
                ],
            )
            for f in found.files
        ],
        complete=found.complete,
        withheld_lines=found.withheld_lines,
        files_url=f"{pr.html_url}/files",
    )


@router.get("/orgs/{org_id}/pull-requests/{pr_id}/impact", response_model=PullRequestImpactOut)
def get_impact(
    pr_id: uuid.UUID,
    ctx: AnyMember,
    db: DbSession,
    github: Annotated[GitHubClient, Depends(get_github_client)],
) -> PullRequestImpactOut:
    """Which files the pull request could affect, and which changed files no test reaches. Worked
    out now from the indexed import statements: no AI, and nothing is stored or written."""
    pr = _pr_in_org(db, ctx.org.id, pr_id)
    index = db.get(RepositoryIndex, pr.repo_id)
    graph = load_graph(db, pr.repo_id)
    if index is None or not graph.indexed:  # nothing to work from, so don't ask GitHub either
        return PullRequestImpactOut(
            index_status=index.status if index else "none",
            commit_sha=None,
            complete=True,
            affected=0,
            untested=0,
            changed_tests=0,
            files=[],
        )
    raw, complete = _files_from_github(db, github, pr)
    report = pull_request_impact(graph, _changed_paths(raw))
    return PullRequestImpactOut(
        index_status=index.status,
        commit_sha=index.commit_sha,
        complete=complete,
        affected=report.affected,
        untested=report.untested,
        changed_tests=report.changed_tests,
        files=[
            FileImpactOut(
                path=f.path,
                status=f.status,
                state=f.state,
                is_test=f.is_test,
                direct=f.direct,
                total=f.total,
                tests=f.tests,
                files=[GraphImpactFile(path=a.path, depth=a.depth) for a in f.files],
                truncated=f.truncated,
            )
            for f in report.files
        ],
    )


def _work_out_brief(
    db: Session, github: GitHubClient, pr: PullRequest
) -> tuple[MergeBrief, BriefFacts, int]:
    """The brief as it is now, what it is based on, and how many open findings went into it."""
    index = db.get(RepositoryIndex, pr.repo_id)
    review = latest_review(db, pr)
    found: list[BriefFinding] = []
    if review is not None and review.status == "ready":
        rows = db.execute(
            select(ReviewFinding.file_path, ReviewFinding.severity).where(
                ReviewFinding.review_id == review.id, ReviewFinding.status == "open"
            )
        )
        found = [BriefFinding(path, severity) for path, severity in rows]
    raw, complete = _files_from_github(db, github, pr)
    impact = pull_request_impact(load_graph(db, pr.repo_id), _changed_paths(raw))
    facts = BriefFacts(
        review_status=review.status if review else "none",
        review_stale=_stale(review, pr) if review else False,
        reviewed_commit=review.head_sha if review else None,
        indexed_commit=index.commit_sha if index else None,
        complete=complete,
    )
    return merge_brief(impact, found), facts, len(found)


@router.get("/orgs/{org_id}/pull-requests/{pr_id}/brief", response_model=MergeBriefOut)
def get_brief(
    pr_id: uuid.UUID,
    ctx: AnyMember,
    db: DbSession,
    github: Annotated[GitHubClient, Depends(get_github_client)],
) -> MergeBriefOut:
    """Which of the pull request's files to look at first, from the latest review's open findings
    and the import graph. Worked out now by fixed rules: no AI, and nothing is stored or written."""
    pr = _pr_in_org(db, ctx.org.id, pr_id)
    repo, _ = _connected(db, pr)
    index = db.get(RepositoryIndex, pr.repo_id)
    brief, facts, findings = _work_out_brief(db, github, pr)
    return MergeBriefOut(
        review_status=facts.review_status,
        review_stale=facts.review_stale,
        reviewed_commit=facts.reviewed_commit,
        index_status=index.status if index else "none",
        indexed_commit=facts.indexed_commit,
        complete=facts.complete,
        findings=findings,
        unplaced_findings=brief.unplaced_findings,
        files=[
            BriefFileOut(
                path=f.path,
                status=f.impact.status,
                look_first=f.look_first,
                findings=f.findings,
                serious=f.serious,
                worst=f.worst,
                state=f.impact.state,
                is_test=f.impact.is_test,
                total=f.impact.total,
                tests=f.impact.tests,
            )
            for f in brief.files
        ],
        can_comment=refusal(pr, repo) is None,
        comment_url=comment_url(pr),
        commented_at=pr.brief_commented_at,
    )


def _may_comment(db: Session, pr: PullRequest) -> tuple[Repository, GithubInstallation]:
    repo, installation = _connected(db, pr)
    reason = refusal(pr, repo)
    if reason is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, reason)
    return repo, installation


@router.get(
    "/orgs/{org_id}/pull-requests/{pr_id}/brief/comment", response_model=BriefCommentPreview
)
def preview_brief_comment(
    pr_id: uuid.UUID,
    ctx: MemberCtx,
    db: DbSession,
    settings: Config,
    github: Annotated[GitHubClient, Depends(get_github_client)],
) -> BriefCommentPreview:
    """The exact comment that posting the brief would put on GitHub. Posts nothing."""
    pr = _pr_in_org(db, ctx.org.id, pr_id)
    repo, _ = _may_comment(db, pr)
    brief, facts, _ = _work_out_brief(db, github, pr)
    body = render(brief, facts, product=settings.product_name)
    return BriefCommentPreview(
        body=body, digest=digest(body), public=not repo.private, url=comment_url(pr)
    )


@router.post("/orgs/{org_id}/pull-requests/{pr_id}/brief/comment", response_model=BriefCommentOut)
def post_brief_comment(
    pr_id: uuid.UUID,
    body: BriefCommentPost,
    ctx: MemberCtx,
    db: DbSession,
    settings: Config,
    github: Annotated[GitHubClient, Depends(get_github_client)],
) -> BriefCommentOut:
    """Post the merge brief on the pull request, or update the comment posted before. The only
    route that writes to GitHub: a person confirms, by digest, the text they were shown."""
    pr = _pr_in_org(db, ctx.org.id, pr_id)
    repo, installation = _may_comment(db, pr)
    enforce_user_rate(
        db,
        ctx.user.id,
        "brief-comment",
        settings.brief_comment_rate_limit_per_minute,
        what="comments",
    )
    brief, facts, _ = _work_out_brief(db, github, pr)
    text = render(brief, facts, product=settings.product_name)
    if digest(text) != body.digest:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "The brief changed since you saw it, so nothing was posted. Read it again first.",
        )
    try:
        posted = post_brief(
            db,
            github,
            org_id=ctx.org.id,
            actor_id=ctx.user.id,
            pr=pr,
            repo=repo,
            installation=installation,
            body=text,
        )
    except BriefCommentRefused as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, str(exc)) from exc
    except GitHubError as exc:
        raise github_http_error(exc, "GitHub no longer shows this pull request") from exc
    return BriefCommentOut(url=posted.url, updated=posted.updated, posted_at=posted.at)


@router.put("/orgs/{org_id}/repos/{repo_id}/brief-comments", response_model=BriefCommentsOut)
def set_brief_comments(
    repo_id: uuid.UUID, body: BriefCommentsSet, ctx: AdminCtx, db: DbSession
) -> BriefCommentsOut:
    """Let members post the merge brief on this repository's pull requests, or stop that. Admins
    only. Turning it on posts nothing, and turning it off leaves posted comments on GitHub."""
    repo = _repo_in_org(db, ctx.org.id, repo_id)
    if repo.brief_comments != body.enabled:
        repo.brief_comments = body.enabled
        record_audit(
            db,
            org_id=ctx.org.id,
            actor_id=ctx.user.id,
            action="repository.brief_comments_changed",
            target_type="repository",
            target_id=repo.id,
            details={"repository": repo.full_name, "enabled": body.enabled},
        )
        db.commit()
    return BriefCommentsOut(repository_id=repo.id, enabled=repo.brief_comments)


@router.get("/orgs/{org_id}/pull-requests/{pr_id}/review", response_model=ReviewOut | None)
def get_review(pr_id: uuid.UUID, ctx: AnyMember, db: DbSession) -> ReviewOut | None:
    pr = _pr_in_org(db, ctx.org.id, pr_id)
    review = db.scalars(
        select(PullRequestReview)
        .where(PullRequestReview.pr_id == pr.id)
        .order_by(PullRequestReview.queued_at.desc())
        .limit(1)
    ).first()
    return _review_out(db, review, pr) if review else None


@router.post("/orgs/{org_id}/pull-requests/{pr_id}/review", response_model=ReviewOut)
def start_review(
    pr_id: uuid.UUID,
    response: Response,
    ctx: MemberCtx,
    db: DbSession,
    settings: Config,
    jobs: JobsDep,
    body: ReviewStart | None = None,
) -> ReviewOut:
    """Review a pull request. Costs tokens, so it needs at least the member role. The review
    is stored here only: nothing is ever posted to GitHub."""
    pr = _pr_in_org(db, ctx.org.id, pr_id)

    missing = settings.llm_missing_settings()
    if missing:
        detail = "AI isn't set up on the server yet. Ask an organization admin."
        if at_least(ctx.role, Role.admin):
            detail = "Missing settings: " + ", ".join(missing)
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, detail)
    enforce_user_rate(
        db, ctx.user.id, "review", settings.review_rate_limit_per_minute, what="reviews"
    )
    enforce_org_daily(db, settings, ctx.org.id)

    force = bool(body and body.force)
    request = request_review(
        db,
        pr,
        ctx.user.id,
        force=force,
        audit=lambda: record_audit(
            db,
            org_id=ctx.org.id,
            actor_id=ctx.user.id,
            action="review.requested",
            target_type="pull_request",
            target_id=pr.id,
            details={"number": pr.number, "force": force},
        ),
    )
    review = request.review
    if request.outcome == "active":
        raise HTTPException(
            status.HTTP_409_CONFLICT, "A review of this pull request is already in progress"
        )
    if request.outcome == "cached":
        response.status_code = status.HTTP_200_OK  # nothing changed since the last review
        return _review_out(db, review, pr)

    assert review.run_id is not None
    queued = _review_out(db, review, pr)
    try:
        jobs.review_pull_request(review.id, review.run_id)
    except JobQueueUnavailable as exc:
        abort_review(db, review.id, review.run_id, str(exc))
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(exc)) from exc
    response.status_code = status.HTTP_202_ACCEPTED
    return queued


@router.put("/orgs/{org_id}/repos/{repo_id}/auto-review", response_model=AutoReviewOut)
def set_auto_review(
    repo_id: uuid.UUID, body: AutoReviewSet, ctx: AdminCtx, db: DbSession
) -> AutoReviewOut:
    """Turn automatic reviews on or off for one repository. Admins only: every review spends the
    workspace's AI budget. Reviews stay in DevPilot; nothing is posted to GitHub."""
    repo = _repo_in_org(db, ctx.org.id, repo_id)
    if repo.auto_review != body.enabled:
        repo.auto_review = body.enabled
        record_audit(
            db,
            org_id=ctx.org.id,
            actor_id=ctx.user.id,
            action="repository.auto_review_changed",
            target_type="repository",
            target_id=repo.id,
            details={"repository": repo.full_name, "enabled": body.enabled},
        )
        db.commit()
    return AutoReviewOut(repository_id=repo.id, enabled=repo.auto_review)


@router.post("/orgs/{org_id}/pull-requests/{pr_id}/review/cancel", response_model=ReviewOut)
def cancel_review(pr_id: uuid.UUID, ctx: MemberCtx, db: DbSession) -> ReviewOut:
    """Stop the latest review of a pull request while it is queued or running. Whoever may start
    one may stop one. Cancelling twice is fine; cancelling a finished review is a conflict."""
    pr = _pr_in_org(db, ctx.org.id, pr_id)
    latest = db.scalars(
        select(PullRequestReview)
        .where(PullRequestReview.pr_id == pr.id)
        .order_by(PullRequestReview.queued_at.desc())
        .limit(1)
    ).first()
    outcome = (
        cancel_job(db, PullRequestReview, PullRequestReview.id, latest.id)
        if latest is not None
        else "finished"
    )
    if latest is None or outcome == "finished":
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "There is nothing to cancel: no review of this pull request is queued or running",
        )
    if outcome == "cancelled":
        record_audit(
            db,
            org_id=ctx.org.id,
            actor_id=ctx.user.id,
            action="review.cancelled",
            target_type="pull_request",
            target_id=pr.id,
            details={"number": pr.number},
        )
        db.commit()
    db.refresh(latest)
    return _review_out(db, latest, pr)


@router.patch("/orgs/{org_id}/review-findings/{finding_id}", response_model=FindingOut)
def update_finding(
    finding_id: uuid.UUID, body: FindingUpdate, ctx: MemberCtx, db: DbSession
) -> FindingOut:
    """Dismiss a finding (or reopen it). Only affects what DevPilot shows."""
    finding = db.scalar(
        select(ReviewFinding)
        .join(PullRequestReview, PullRequestReview.id == ReviewFinding.review_id)
        .join(PullRequest, PullRequest.id == PullRequestReview.pr_id)
        .join(Repository, Repository.id == PullRequest.repo_id)
        .join(GithubInstallation, GithubInstallation.id == Repository.installation_id)
        .where(ReviewFinding.id == finding_id, GithubInstallation.org_id == ctx.org.id)
    )
    if finding is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Finding not found")
    finding.status = body.status
    record_audit(
        db,
        org_id=ctx.org.id,
        actor_id=ctx.user.id,
        action="review.finding_updated",
        target_type="review_finding",
        target_id=finding.id,
        details={"status": body.status},
    )
    db.commit()
    return _finding_out(finding)
