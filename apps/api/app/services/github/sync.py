"""Pulling GitHub data into our database.

All upserts live here and are shared by the full sync and the webhook handlers, so both
paths store data identically. Only what the dashboards need is kept: no PR/issue bodies
and no file contents. Anything text-heavy is fetched fresh when an AI feature needs it.
"""

import logging
from collections.abc import Callable, Iterable
from datetime import UTC, datetime, timedelta
from typing import Any, cast

from sqlalchemy import CursorResult, or_, select, update
from sqlalchemy.dialects import postgresql, sqlite
from sqlalchemy.orm import Session, sessionmaker

from app.db.models import (
    Commit,
    GithubInstallation,
    Issue,
    PullRequest,
    Repository,
    WorkflowRun,
)
from app.services.github.client import GitHubClient, GitHubError, GitHubRateLimited
from app.services.job_scope import act_for, org_of_installation

logger = logging.getLogger(__name__)

STALE_AFTER = timedelta(minutes=15)
MAX_REPOS_PER_SYNC = 100
MAX_REPO_PAGES = 10  # 100 repositories a page


# ---------- small helpers ----------


def ts(value: object) -> datetime | None:
    """GitHub sends ISO-8601 strings, and epoch seconds in a few webhook fields."""
    if value is None or value == "":
        return None
    if isinstance(value, int | float):
        return datetime.fromtimestamp(value, UTC)
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None


def clip(value: object, length: int) -> str | None:
    if value is None:
        return None
    return str(value)[:length]


def _login(user: Any) -> str | None:
    return clip(user.get("login"), 100) if isinstance(user, dict) else None


# ---------- upserts (shared by sync and webhooks) ----------


# What a new row needs before GitHub's data is filled in.
_BLANK: dict[type[Any], dict[str, str]] = {
    PullRequest: {"title": "", "state": "open", "html_url": ""},
    Issue: {"title": "", "state": "open", "html_url": ""},
    Commit: {"message_headline": ""},
    WorkflowRun: {},
}


def _rows[Row: (PullRequest, Issue, Commit, WorkflowRun)](
    db: Session, model: type[Row], repo_id: Any, name: str, keys: Iterable[Any]
) -> dict[Any, Row]:
    """The repository's rows with these keys (`name` is their column); missing ones are created.

    An event and a sync, or two events, can bring the same new row at once. The unique index
    decides: whoever comes second waits for the first and then uses that row, instead of failing.
    In the order of their keys, so two that bring several rows never wait for each other."""
    wanted = sorted(set(keys))
    column = getattr(model, name)
    stored = select(model).where(model.repo_id == repo_id).execution_options(populate_existing=True)
    found = {getattr(r, name): r for r in db.scalars(stored.where(column.in_(wanted)))}
    missing = [k for k in wanted if k not in found]
    if missing:
        # SQLite is what the test suite uses when it has no PostgreSQL.
        insert = sqlite.insert if db.get_bind().dialect.name == "sqlite" else postgresql.insert
        db.execute(
            insert(model).on_conflict_do_nothing(index_elements=["repo_id", name]),
            [{"repo_id": repo_id, name: key, **_BLANK[model]} for key in missing],
        )
        found |= {getattr(r, name): r for r in db.scalars(stored.where(column.in_(missing)))}
    return found


def _stored_time(at: datetime | None) -> datetime | None:
    # SQLite returns naive datetimes
    return at.replace(tzinfo=UTC) if at is not None and at.tzinfo is None else at


def is_outdated(stored: datetime | None, sent: datetime | None) -> bool:
    """Whether GitHub's data is older than what we have. Events can arrive in any order, and a
    listing can be older than an event that came in while it was read."""
    known = _stored_time(stored)
    return known is not None and sent is not None and sent < known


def apply_repo_fields(repo: Repository, item: dict[str, Any]) -> None:
    owner = item.get("owner") or {}
    repo.full_name = clip(item["full_name"], 200) or ""
    repo.name = clip(item.get("name"), 100) or repo.full_name.split("/")[-1]
    repo.owner_login = clip(owner.get("login"), 100) or repo.full_name.split("/")[0]
    repo.private = bool(item.get("private", False))
    repo.archived = bool(item.get("archived", False))
    repo.default_branch = clip(item.get("default_branch"), 100)
    repo.description = clip(item.get("description"), 500)
    repo.html_url = clip(item.get("html_url"), 300) or ""
    repo.language = clip(item.get("language"), 50)
    pushed = ts(item.get("pushed_at"))
    if pushed:
        repo.pushed_at = pushed


def upsert_repositories(
    db: Session,
    installation: GithubInstallation,
    items: list[dict[str, Any]],
    *,
    complete: bool = True,
) -> list[Repository]:
    """Store the installation's repositories. Ones missing from the listing are deleted with
    their data, but only when `complete` says the listing was whole: a listing cut short by the
    page limit says nothing about the repositories past it."""
    existing = {
        r.github_id: r
        for r in db.scalars(select(Repository).where(Repository.installation_id == installation.id))
    }
    seen: set[int] = set()
    for item in items:
        gid = int(item["id"])
        seen.add(gid)
        repo = existing.get(gid)
        if repo is None:
            repo = Repository(installation_id=installation.id, github_id=gid)
            db.add(repo)
            existing[gid] = repo
        apply_repo_fields(repo, item)
    if complete:
        for gid in [g for g in existing if g not in seen]:  # no longer shared with the app
            db.delete(existing.pop(gid))
    db.flush()
    return list(existing.values())


def upsert_pull_requests(
    db: Session, repo_id: Any, items: list[dict[str, Any]]
) -> list[PullRequest]:
    """Insert or update pull requests from GitHub's data; returns their rows, in `items` order."""
    if not items:
        return []
    rows = _rows(db, PullRequest, repo_id, "number", (int(i["number"]) for i in items))
    for item in items:
        pr = rows[int(item["number"])]
        if is_outdated(pr.gh_updated_at, ts(item.get("updated_at"))):
            continue
        pr.title = clip(item.get("title"), 300) or ""
        pr.state = "open" if item.get("state") == "open" else "closed"
        pr.draft = bool(item.get("draft", False))
        pr.merged = bool(item.get("merged")) or item.get("merged_at") is not None
        sha = str((item.get("head") or {}).get("sha") or "")
        pr.head_sha = sha if len(sha) == 40 else None
        pr.author_login = _login(item.get("user"))
        pr.html_url = clip(item.get("html_url"), 300) or ""
        pr.gh_created_at = ts(item.get("created_at"))
        pr.gh_updated_at = ts(item.get("updated_at"))
        pr.gh_closed_at = ts(item.get("closed_at"))
    return [rows[int(i["number"])] for i in items]


def upsert_issues(db: Session, repo_id: Any, items: list[dict[str, Any]]) -> None:
    items = [i for i in items if "pull_request" not in i]  # the issues API also lists PRs
    if not items:
        return
    rows = _rows(db, Issue, repo_id, "number", (int(i["number"]) for i in items))
    for item in items:
        issue = rows[int(item["number"])]
        if is_outdated(issue.gh_updated_at, ts(item.get("updated_at"))):
            continue
        issue.title = clip(item.get("title"), 300) or ""
        issue.state = "open" if item.get("state") == "open" else "closed"
        issue.author_login = _login(item.get("user"))
        issue.html_url = clip(item.get("html_url"), 300) or ""
        issue.comments = int(item.get("comments") or 0)
        issue.gh_created_at = ts(item.get("created_at"))
        issue.gh_updated_at = ts(item.get("updated_at"))
        issue.gh_closed_at = ts(item.get("closed_at"))


def upsert_commits(db: Session, repo_id: Any, commits: list[dict[str, Any]]) -> None:
    """`commits` are already normalised: sha, message, author_login, author_name, at, url."""
    if not commits:
        return
    rows = _rows(db, Commit, repo_id, "sha", (c["sha"] for c in commits))
    for c in commits:
        row = rows[c["sha"]]
        row.message_headline = (
            clip((c["message"] or "").splitlines()[0] if c["message"] else "", 300) or ""
        )
        row.author_login = clip(c.get("author_login"), 100)
        row.author_name = clip(c.get("author_name"), 200)
        row.committed_at = c.get("at")
        row.html_url = clip(c.get("url"), 300)


def commit_from_api(item: dict[str, Any]) -> dict[str, Any]:
    commit = item.get("commit") or {}
    author = commit.get("author") or {}
    committer = commit.get("committer") or {}
    return {
        "sha": str(item["sha"]),
        "message": commit.get("message") or "",
        "author_login": _login(item.get("author")),
        "author_name": author.get("name"),
        "at": ts(author.get("date") or committer.get("date")),
        "url": item.get("html_url"),
    }


def commit_from_push(item: dict[str, Any]) -> dict[str, Any]:
    author = item.get("author") or {}
    return {
        "sha": str(item["id"]),
        "message": item.get("message") or "",
        "author_login": author.get("username"),
        "author_name": author.get("name"),
        "at": ts(item.get("timestamp")),
        "url": item.get("url"),
    }


def upsert_workflow_runs(db: Session, repo_id: Any, items: list[dict[str, Any]]) -> None:
    if not items:
        return
    rows = _rows(db, WorkflowRun, repo_id, "run_id", (int(i["id"]) for i in items))
    for item in items:
        run = rows[int(item["id"])]
        sent = ts(item.get("updated_at"))
        if is_outdated(run.gh_updated_at, sent):
            continue
        # GitHub's times are whole seconds, and a short run starts and ends within one.
        unfinished_again = run.status == "completed" and item.get("status") != "completed"
        if unfinished_again and sent is not None and sent == _stored_time(run.gh_updated_at):
            continue
        run.name = clip(item.get("name"), 200)
        run.event = clip(item.get("event"), 40)
        run.status = clip(item.get("status"), 20)
        run.conclusion = clip(item.get("conclusion"), 20)
        run.head_branch = clip(item.get("head_branch"), 200)
        run.head_sha = clip(item.get("head_sha"), 40)
        run.run_number = item.get("run_number")
        run.html_url = clip(item.get("html_url"), 300)
        run.gh_created_at = ts(item.get("created_at"))
        run.gh_updated_at = ts(item.get("updated_at"))


def close_vanished_open_items(
    db: Session, model: type[PullRequest] | type[Issue], repo_id: Any, open_numbers: set[int]
) -> None:
    """After a *complete* listing of open items, anything we still have as open has closed."""
    db.execute(
        update(model)
        .where(model.repo_id == repo_id, model.state == "open", model.number.not_in(open_numbers))
        .values(state="closed")
    )


# ---------- full sync ----------


def _soft[T](call: Callable[[], T], default: T) -> T:
    """Run a GitHub call; treat 'empty repo', 'not found', 'no permission' and 'issues
    disabled' (410, common on forks) as no data instead of failing the whole repository."""
    try:
        return call()
    except GitHubRateLimited:
        raise
    except GitHubError as exc:
        if exc.status in (403, 404, 409, 410):
            return default
        raise


def sync_repository(
    db: Session, client: GitHubClient, installation: GithubInstallation, repo: Repository
) -> None:
    iid, full = installation.installation_id, repo.full_name

    open_prs, prs_complete = client.installation_paginate(
        iid,
        f"/repos/{full}/pulls",
        {"state": "open", "sort": "updated", "direction": "desc"},
        max_pages=3,
    )
    recent_closed_prs = client.installation_get(
        iid,
        f"/repos/{full}/pulls",
        {"state": "closed", "sort": "updated", "direction": "desc", "per_page": 50},
    )
    upsert_pull_requests(db, repo.id, open_prs + recent_closed_prs)
    if prs_complete:
        close_vanished_open_items(db, PullRequest, repo.id, {int(p["number"]) for p in open_prs})
    db.commit()  # an event about one of these waits for us, so don't ask GitHub before this

    # incomplete, so nothing is marked closed just because the listing was unavailable
    no_listing: tuple[list[dict[str, Any]], bool] = ([], False)
    listing = _soft(
        lambda: client.installation_paginate(
            iid,
            f"/repos/{full}/issues",
            {"state": "open", "sort": "updated", "direction": "desc"},
            max_pages=3,
        ),
        no_listing,
    )
    open_issues_raw, issues_complete = listing
    recent_closed_issues: list[dict[str, Any]] = _soft(
        lambda: client.installation_get(
            iid,
            f"/repos/{full}/issues",
            {"state": "closed", "sort": "updated", "direction": "desc", "per_page": 50},
        ),
        [],
    )
    open_issues = [i for i in open_issues_raw if "pull_request" not in i]
    upsert_issues(db, repo.id, open_issues + recent_closed_issues)
    if issues_complete:
        close_vanished_open_items(db, Issue, repo.id, {int(i["number"]) for i in open_issues})
    db.commit()

    commits: list[dict[str, Any]] = _soft(
        lambda: client.installation_get(iid, f"/repos/{full}/commits", {"per_page": 30}), []
    )
    upsert_commits(db, repo.id, [commit_from_api(c) for c in commits])
    db.commit()

    runs: dict[str, Any] = _soft(
        lambda: client.installation_get(iid, f"/repos/{full}/actions/runs", {"per_page": 20}), {}
    )
    upsert_workflow_runs(db, repo.id, runs.get("workflow_runs", []))


def begin_sync(db: Session, installation_pk: Any) -> bool:
    """Atomically claim the sync slot. False if another sync is already running."""
    now = datetime.now(UTC)
    result = cast(
        CursorResult[Any],
        db.execute(
            update(GithubInstallation)
            .where(
                GithubInstallation.id == installation_pk,
                or_(
                    GithubInstallation.sync_status != "running",
                    GithubInstallation.sync_started_at < now - STALE_AFTER,
                ),
            )
            .values(sync_status="running", sync_started_at=now, sync_error=None)
            # the database does the comparison; don't re-evaluate it in Python on loaded rows
            .execution_options(synchronize_session=False)
        ),
    )
    db.commit()
    return result.rowcount == 1


def take_over_sync(db: Session, installation_pk: Any, claim: datetime) -> bool:
    """Take over a slot the API claimed with begin_sync(). `claim` is the sync_started_at it
    set. Re-stamping the slot means a second delivery of the same message (Celery delivers
    again after a crash, and can deliver twice) finds a different stamp and does nothing,
    exactly like a second begin_sync() would."""
    aware = claim if claim.tzinfo else claim.replace(tzinfo=UTC)  # SQLite returns naive times
    now = max(datetime.now(UTC), aware + timedelta(microseconds=1))  # the stamp must change
    result = cast(
        CursorResult[Any],
        db.execute(
            update(GithubInstallation)
            .where(
                GithubInstallation.id == installation_pk,
                GithubInstallation.sync_status == "running",
                GithubInstallation.sync_started_at == claim,
            )
            .values(sync_started_at=now)
            .execution_options(synchronize_session=False)
        ),
    )
    db.commit()
    return result.rowcount == 1


def release_sync(db: Session, installation_pk: Any, error: str) -> None:
    """Undo begin_sync() when the job could not be queued, so the installation isn't left
    looking busy until the stale-lock timeout."""
    db.execute(
        update(GithubInstallation)
        .where(
            GithubInstallation.id == installation_pk,
            GithubInstallation.sync_status == "running",
        )
        .values(sync_status="failed", sync_error=error[:500])
        .execution_options(synchronize_session=False)
    )
    db.commit()


def run_sync(
    factory: sessionmaker[Session],
    client: GitHubClient,
    installation_pk: Any,
    *,
    claim: datetime | None = None,
) -> bool:
    """Sync one installation. Safe to run as a background task: it owns its session.

    `claim` is the stamp of a begin_sync() the caller already made, so an API response could
    report "running" straight away. The job still checks the slot carries that stamp before it
    starts (take_over_sync), so a duplicate delivery never runs a second sync.
    """
    with factory() as db:
        claimed = (
            take_over_sync(db, installation_pk, claim)
            if claim is not None
            else begin_sync(db, installation_pk)
        )
        if not claimed:
            return False

        status, error = "idle", None
        try:
            act_for(db, org_of_installation(db, installation_pk))  # see app.services.job_scope
            installation = db.get(GithubInstallation, installation_pk)
            if installation is None:
                return False
            error = _sync_installation(db, client, installation)
        except GitHubRateLimited as exc:
            db.rollback()
            status = "failed"
            when = (
                datetime.fromtimestamp(exc.reset_at, UTC).strftime("%H:%M UTC")
                if exc.reset_at
                else "later"
            )
            error = f"GitHub rate limit reached. Try again after {when}."
        except GitHubError as exc:
            db.rollback()
            status = "failed"
            error = (
                "This installation was not found on GitHub. Reconnect it."
                if exc.status == 404
                else clip(f"GitHub error: {exc}", 500)
            )
        except Exception:
            db.rollback()
            if db.get(GithubInstallation, installation_pk, populate_existing=True) is None:
                logger.info("GitHub sync stopped: the account was disconnected meanwhile")
                return False
            logger.exception("GitHub sync crashed")
            status, error = "failed", "Unexpected error during sync"

        installation = db.get(GithubInstallation, installation_pk)
        if installation is not None:
            installation.sync_status = status
            installation.sync_error = error
            if status == "idle":
                installation.last_synced_at = datetime.now(UTC)
            db.commit()
        return status == "idle"


def _sync_installation(
    db: Session, client: GitHubClient, installation: GithubInstallation
) -> str | None:
    items, complete = client.installation_paginate(
        installation.installation_id,
        "/installation/repositories",
        key="repositories",
        max_pages=MAX_REPO_PAGES,
    )
    repos = upsert_repositories(db, installation, items, complete=complete)
    db.commit()
    notes = (
        []
        if complete
        else [
            f"GitHub listed more than {len(items)} repositories; repositories past those"
            " were not checked or removed"
        ]
    )

    repos.sort(key=lambda r: r.pushed_at.timestamp() if r.pushed_at else 0, reverse=True)
    failures = 0
    for repo in repos[:MAX_REPOS_PER_SYNC]:
        try:
            sync_repository(db, client, installation, repo)
            db.commit()
        except GitHubRateLimited:
            raise
        except GitHubError:
            db.rollback()
            failures += 1
            logger.warning("Could not sync repository %s", repo.full_name)
    if failures:
        total = min(len(repos), MAX_REPOS_PER_SYNC)
        notes.insert(0, f"{failures} of {total} repositories could not be fully synced")
    elif len(repos) > MAX_REPOS_PER_SYNC:
        notes.insert(
            0, f"Synced the {MAX_REPOS_PER_SYNC} most recently active of {len(repos)} repositories"
        )
    return clip(". ".join(notes), 500) if notes else None
