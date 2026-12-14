"""Posting the merge brief to GitHub: the only thing this app writes there (docs/REVIEWS.md).

- A person asks for it each time, on a repository whose admin allowed it, after seeing the exact
  text. The text is made here from fixed sentences, counts and file names: no model text, no code.
- One comment per pull request. Posting again updates it. A post is claimed first, so two people at
  once can't add two, and before adding one we look for ours, in case an earlier answer was lost.
"""

import hashlib
import re
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, cast

from sqlalchemy import CursorResult, or_, select, update
from sqlalchemy.orm import Session

from app.db.models import GithubInstallation, PullRequest, Repository
from app.services.audit import record_audit
from app.services.github.client import GitHubClient, GitHubError
from app.services.review.brief import BriefFile, MergeBrief

MARKER = "<!-- merge-brief -->"  # invisible on GitHub; how we recognise our comment
MAX_FILES = 20
MAX_PATH = 300
CLAIM = timedelta(minutes=10)  # longer than every GitHub call of one post can take together


class BriefCommentRefused(Exception):
    """Can't be posted as things are. The message is safe to show."""


@dataclass(frozen=True)
class BriefFacts:
    """What the brief was worked out from."""

    review_status: str  # "none" when never reviewed
    review_stale: bool
    review_read_nothing: bool  # finished, but there was no file it could read
    reviewed_commit: str | None
    indexed_commit: str | None
    complete: bool  # False when the pull request has more files than were read


# ---------- the text ----------


def _count(n: int, one: str, many: str) -> str:
    return f"{n} {one if n == 1 else many}"


def _code(path: str) -> str:
    """A file name as inert text. Names come from the repository, so one could hold backticks,
    line breaks, mentions or HTML: inside a code span longer than any run of backticks in it,
    GitHub renders none of that."""
    clean = "".join(ch if ch.isprintable() else "\N{REPLACEMENT CHARACTER}" for ch in path)
    if len(clean) > MAX_PATH:
        clean = "…" + clean[-MAX_PATH:]
    fence = "`" * (max((len(run) for run in re.findall("`+", clean)), default=0) + 1)
    pad = " " if "`" in clean else ""
    return f"{fence}{pad}{clean}{pad}{fence}"


def _reasons(f: BriefFile) -> str:
    out: list[str] = []
    if f.findings:
        out.append(f"{_count(f.findings, 'finding', 'findings')}, the most serious {f.worst}")
    if f.impact.state == "known" and f.impact.total:
        out.append(f"{_count(f.impact.total, 'file depends', 'files depend')} on it")
        if f.impact.status == "removed":
            out.append("removed here")
        elif not f.impact.is_test:
            tests = f.impact.tests
            reach = f"{_count(tests, 'test reaches', 'tests reach')} it"
            out.append(reach if tests else "no indexed test reaches it")
    return "; ".join(out)


def render(brief: MergeBrief, facts: BriefFacts, *, product: str) -> str:
    """The comment, as Markdown. The same brief always gives the same text, so the text a person
    confirmed can be compared with the text about to be posted."""
    first = [f for f in brief.files if f.look_first]
    rest = [f for f in brief.files if not f.look_first]
    known = sum(1 for f in rest if f.impact.state == "known")
    unknown = len(rest) - known
    lines = [MARKER, "### Merge brief", ""]
    if first:
        lines += ["Look at these first:", ""]
        lines += [
            f"{i}. {_code(f.path)}: {_reasons(f)}" for i, f in enumerate(first[:MAX_FILES], 1)
        ]
        if len(first) > MAX_FILES:
            more = len(first) - MAX_FILES
            lines += ["", f"And {_count(more, 'more file', 'more files')} to look at."]
    else:
        lines.append("Nothing stands out by these rules. That isn't a sign the change is safe.")

    notes: list[str] = []
    if known:
        what = _count(known, "other changed file has", "other changed files have")
        notes.append(f"{what} no findings and little reach.")
    if unknown:
        what = _count(unknown, "file isn't", "files aren't")
        them = "it" if unknown == 1 else "them"
        notes.append(f"{what} in the import map, so what depends on {them} is unknown.")
    if not facts.complete:
        notes.append("This pull request has more files than could be read; some are missing here.")
    if facts.review_status == "ready":
        at = f" of commit {facts.reviewed_commit[:7]}" if facts.reviewed_commit else ""
        if facts.review_read_nothing:
            notes.append(f"The AI review{at} had no file it could read.")
        else:
            notes.append(f"Findings come from the AI review{at}.")
        if facts.review_stale:
            notes.append("The pull request changed after that review.")
    else:
        notes.append("No finished AI review, so this is based on imports alone.")
    if facts.indexed_commit:
        sha = facts.indexed_commit[:7]
        notes.append(f"Reach comes from the default branch as indexed at {sha}.")
    else:
        notes.append("The repository has no finished index, so reach is unknown.")
    lines += ["", *(f"- {n}" for n in notes), ""]
    lines.append(f"_Ordered by fixed rules, not a verdict on the change. Posted from {product}._")
    return "\n".join(lines) + "\n"


def digest(body: str) -> str:
    return hashlib.sha256(body.encode()).hexdigest()


# ---------- posting ----------


@dataclass(frozen=True)
class Posted:
    url: str
    updated: bool  # False when a new comment was added
    at: datetime


def comment_url(pr: PullRequest) -> str | None:
    return f"{pr.html_url}#issuecomment-{pr.brief_comment_id}" if pr.brief_comment_id else None


def refusal(pr: PullRequest, repo: Repository) -> str | None:
    """Why nothing may be posted on this pull request now, or None."""
    if not repo.brief_comments:
        return (
            "Posting to GitHub is turned off for this repository. "
            "An admin can turn it on from the repository's Overview tab."
        )
    if pr.state != "open":
        return "Only open pull requests can get the brief as a comment."
    return None


def _claim(db: Session, pr: PullRequest) -> datetime | None:
    """Take the right to post on this pull request, checking the rules again in the same statement.
    Returns the stamp that marks it as ours, or None if it can't be had."""
    now = datetime.now(UTC)
    allowed = select(Repository.id).where(
        Repository.id == PullRequest.repo_id, Repository.brief_comments
    )
    free = or_(PullRequest.brief_claimed_at.is_(None), PullRequest.brief_claimed_at < now - CLAIM)
    taken = cast(
        CursorResult[Any],
        db.execute(
            update(PullRequest)
            .where(PullRequest.id == pr.id, PullRequest.state == "open", allowed.exists(), free)
            .values(brief_claimed_at=now)
            .execution_options(synchronize_session=False)
        ),
    )
    db.commit()
    return now if taken.rowcount == 1 else None


def _release(db: Session, pr_id: uuid.UUID, stamp: datetime) -> None:
    """Give the claim up, if it is still ours."""
    db.execute(
        update(PullRequest)
        .where(PullRequest.id == pr_id, PullRequest.brief_claimed_at == stamp)
        .values(brief_claimed_at=None)
        .execution_options(synchronize_session=False)
    )


def _write(
    github: GitHubClient, installation_id: int, repo: Repository, pr: PullRequest, body: str
) -> tuple[int, bool]:
    """Update our comment, or add it if there is none. Returns its id and whether it existed."""

    def replace(comment_id: int) -> bool:
        try:
            github.update_pull_request_comment(
                installation_id, repo.github_id, repo.full_name, comment_id, body
            )
        except GitHubError as exc:
            if exc.status in (404, 410):  # someone deleted it on GitHub
                return False
            raise
        return True

    if pr.brief_comment_id is not None and replace(pr.brief_comment_id):
        return pr.brief_comment_id, True
    found = github.find_own_comment(installation_id, repo.full_name, pr.number, MARKER)
    if found is not None and replace(found):
        return found, True
    made = github.create_pull_request_comment(
        installation_id, repo.github_id, repo.full_name, pr.number, body
    )
    return made, False


def post_brief(
    db: Session,
    github: GitHubClient,
    *,
    org_id: uuid.UUID,
    actor_id: uuid.UUID,
    pr: PullRequest,
    repo: Repository,
    installation: GithubInstallation,
    body: str,
) -> Posted:
    """Put `body`, which the person confirmed, on the pull request. Raises BriefCommentRefused or
    GitHubError; then nothing is recorded, and trying again is safe."""
    stamp = _claim(db, pr)
    if stamp is None:
        db.refresh(pr)
        db.refresh(repo)
        raise BriefCommentRefused(
            refusal(pr, repo) or "Someone is already posting this brief. Look again in a moment."
        )
    pr_id = pr.id
    try:
        db.refresh(pr)  # the comment id as it is now that nobody else can change it
        db.commit()  # no transaction stays open while GitHub answers
        comment_id, existed = _write(github, installation.installation_id, repo, pr, body)
    except BaseException:
        db.rollback()
        _release(db, pr_id, stamp)
        db.commit()
        raise
    at = datetime.now(UTC)
    db.execute(
        update(PullRequest)
        .where(PullRequest.id == pr_id)
        .values(brief_comment_id=comment_id, brief_commented_at=at)
        .execution_options(synchronize_session=False)
    )
    _release(db, pr_id, stamp)
    record_audit(
        db,
        org_id=org_id,
        actor_id=actor_id,
        action="brief.posted",
        target_type="pull_request",
        target_id=pr_id,
        details={"number": pr.number, "repository": repo.full_name, "updated": existed},
    )
    db.commit()
    db.refresh(pr)
    return Posted(url=comment_url(pr) or pr.html_url, updated=existed, at=at)
