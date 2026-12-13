"""Automatic pull request reviews (docs/REVIEWS.md, "Automatic reviews"): an admin turns them on per
repository; GitHub's pull request events then reserve a review in the webhook's transaction."""

import uuid
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from httpx2 import Response
from pydantic import SecretStr
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings, get_settings
from app.db.models import PullRequest, PullRequestReview, WebhookDelivery
from app.jobs import tasks
from app.main import app
from app.services.github.client import GitHubClient
from app.services.github.webhooks import process_event
from app.services.llm.errors import LLMAuthError
from app.services.review.pipeline import request_review
from tests.conftest import ON_POSTGRES, Person, World
from tests.github_helpers import INSTALLATION_ID, FakeGitHub, make_pr, post_hook
from tests.member_helpers import join
from tests.review_helpers import ReviewEnv, finding, make_review_env, review_json
from tests.test_audit_log import entries as audit_entries

API = "/api/v1"
PersonFactory = Callable[[str], Person]
REPO_PAYLOAD = {"id": 101, "full_name": "octo-org/api"}
OTHER = "d" * 40
SAME = "c" * 40  # the head commit the fake GitHub reports, so the one a review records
LATER = "2026-11-03T00:00:00Z"  # make_pr says the pull request was last updated 2026-11-02


@pytest.fixture
def env(
    client: TestClient,
    world: World,
    fake_github: FakeGitHub,
    gh_client: GitHubClient,
    session_factory: sessionmaker[Session],
    gh_settings: Settings,
) -> ReviewEnv:
    return make_review_env(client, world, fake_github, gh_client, session_factory, gh_settings)


def repo_id(e: ReviewEnv) -> str:
    repos = e.client.get(f"{API}/orgs/{e.world.org_id}/repos", headers=e.world.owner.headers).json()
    return str(next(r["id"] for r in repos if r["full_name"] == "octo-org/api"))


def switch(e: ReviewEnv, enabled: bool, who: Person | None = None, repo: str | None = None) -> Response:
    return e.client.put(
        f"{API}/orgs/{e.world.org_id}/repos/{repo or repo_id(e)}/auto-review",
        json={"enabled": enabled},
        headers=(who or e.world.owner).headers,
    )


def hook(
    e: ReviewEnv,
    action: str,
    number: int = 1,
    updated: str | None = None,
    sha: str | None = None,
    **pr: Any,
) -> str:
    item = make_pr(number, **pr)
    if sha:
        item["head"] = {"sha": sha, "ref": "feature"}
    if updated:
        item["updated_at"] = updated
    payload = {
        "installation": {"id": INSTALLATION_ID},
        "repository": REPO_PAYLOAD,
        "action": action,
        "pull_request": item,
    }
    res = post_hook(e.client, "pull_request", payload)
    assert res.status_code == 200, res.text
    status: str = res.json()["status"]
    return status


def reviews(e: ReviewEnv, number: int = 1) -> list[PullRequestReview]:
    with e.factory() as db:
        rows = list(
            db.scalars(
                select(PullRequestReview)
                .where(PullRequestReview.pr_id == e.prs[number])
                .order_by(PullRequestReview.queued_at)
            )
        )
        db.expunge_all()
        return rows


def use(e: ReviewEnv, **changes: Any) -> Settings:
    settings = e.settings.model_copy(update=changes)
    app.dependency_overrides[get_settings] = lambda: settings
    return settings


def add_member(e: ReviewEnv, person: PersonFactory, role: str) -> Person:
    who = person(f"{role}@example.com")
    assert join(e.client, e.world.org_id, who, role, e.world.owner.headers).status_code in (200, 201)
    return who


# ---------- the switch ----------


def test_automatic_reviews_are_off_until_an_admin_turns_them_on(env: ReviewEnv) -> None:
    repos = env.client.get(f"{API}/orgs/{env.world.org_id}/repos", headers=env.world.owner.headers)
    assert next(r for r in repos.json() if r["full_name"] == "octo-org/api")["auto_review"] is False
    assert hook(env, "opened") == "pull request recorded"
    assert reviews(env) == []


def test_only_admins_and_owners_turn_them_on(env: ReviewEnv, person: PersonFactory) -> None:
    member, viewer = add_member(env, person, "member"), add_member(env, person, "viewer")
    admin = add_member(env, person, "admin")
    assert switch(env, True, member).status_code == 403
    assert switch(env, True, viewer).status_code == 403
    res = switch(env, True, admin)
    assert res.status_code == 200 and res.json() == {"repository_id": repo_id(env), "enabled": True}
    assert switch(env, False).json()["enabled"] is False  # the owner too


def test_an_unknown_repository_is_404(env: ReviewEnv) -> None:
    assert switch(env, True, repo=str(uuid.uuid4())).status_code == 404


def test_the_switch_is_audited_only_when_it_changes(env: ReviewEnv) -> None:
    switch(env, True)
    switch(env, True)
    switch(env, False)
    changed = [
        e for e in audit_entries(env.client, env.world.owner, env.world.org_id)
        if e["action"] == "repository.auto_review_changed"
    ]  # fmt: skip
    assert [e["details"]["enabled"] for e in reversed(changed)] == [True, False]
    assert changed[0]["details"]["repository"] == "octo-org/api"
    assert changed[0]["actor_id"] == str(env.world.owner.id)


# ---------- what starts a review ----------


def test_an_opened_pull_request_is_reviewed_without_anyone_asking(env: ReviewEnv) -> None:
    switch(env, True)
    env.script(review_json([finding()]))
    assert hook(env, "opened") == "pull request recorded; automatic review queued"
    [review] = reviews(env)
    assert review.status == "ready" and review.automatic and review.requested_by is None
    assert len(env.findings()) == 1

    url = f"{API}/orgs/{env.world.org_id}/pull-requests/{env.prs[1]}/review"
    assert env.client.get(url, headers=env.world.owner.headers).json()["automatic"] is True
    listed = env.client.get(f"{API}/orgs/{env.world.org_id}/pull-requests", headers=env.world.owner.headers)
    brief = next(p for p in listed.json() if p["number"] == 1)["review"]
    assert brief["automatic"] is True and brief["serious_findings"] == 1

    [entry] = [
        e for e in audit_entries(env.client, env.world.owner, env.world.org_id)
        if e["action"] == "review.auto_requested"
    ]  # fmt: skip
    assert entry["actor_id"] is None
    assert entry["details"] == {"number": 1, "trigger": "opened", "replaced": False}


@pytest.mark.parametrize("action", ["reopened", "ready_for_review", "synchronize"])
def test_reopening_marking_ready_and_new_commits_start_one_too(env: ReviewEnv, action: str) -> None:
    switch(env, True)
    env.script(review_json())
    assert hook(env, action).endswith("automatic review queued")
    assert [r.automatic for r in reviews(env)] == [True]


@pytest.mark.parametrize("action", ["edited", "labeled", "closed", "assigned", "review_requested"])
def test_other_pull_request_events_start_nothing(env: ReviewEnv, action: str) -> None:
    switch(env, True)
    assert hook(env, action) == "pull request recorded"
    assert reviews(env) == []


def test_drafts_and_closed_pull_requests_are_skipped(env: ReviewEnv) -> None:
    switch(env, True)
    assert hook(env, "opened", 2, draft=True).endswith("skipped: draft or closed")
    assert hook(env, "reopened", 1, state="closed").endswith("skipped: draft or closed")
    assert reviews(env, 2) == [] and reviews(env, 1) == []
    env.set_pr(2, files=[])
    env.script(review_json())
    assert hook(env, "ready_for_review", 2, updated=LATER).endswith("automatic review queued")


def test_a_manual_review_is_not_marked_automatic(env: ReviewEnv) -> None:
    env.script(review_json())
    url = f"{API}/orgs/{env.world.org_id}/pull-requests/{env.prs[1]}/review"
    assert env.client.post(url, headers=env.world.owner.headers).status_code == 202
    assert env.client.get(url, headers=env.world.owner.headers).json()["automatic"] is False


# ---------- new commits ----------


def test_new_commits_are_reviewed_again_and_a_repeat_event_is_not(env: ReviewEnv) -> None:
    switch(env, True)
    env.script(review_json(), review_json([finding()]))
    hook(env, "opened")
    assert hook(env, "synchronize", updated=LATER).endswith("automatic review queued")
    assert [r.status for r in reviews(env)] == ["ready", "ready"]
    # The same state again (GitHub sends several events for one push): the review is current.
    assert hook(env, "synchronize", updated=LATER).endswith("automatic review not needed (cached)")
    assert len(reviews(env)) == 2


@pytest.mark.parametrize("action", ["reopened", "ready_for_review"])
def test_code_already_reviewed_is_not_reviewed_again(env: ReviewEnv, action: str) -> None:
    """Closing, reopening or marking ready changes GitHub's updated_at but not the code."""
    switch(env, True)
    env.script(review_json(), review_json())
    hook(env, "opened", sha=SAME)
    assert hook(env, action, updated=LATER, sha=SAME).endswith("not needed (cached)")
    [only] = reviews(env)
    assert only.pr_updated_at is not None
    later = datetime(2026, 11, 3, tzinfo=UTC)
    assert only.pr_updated_at.replace(tzinfo=UTC) == later  # so it isn't shown as out of date


def test_reopening_with_different_code_is_reviewed(env: ReviewEnv) -> None:
    switch(env, True)
    env.script(review_json(), review_json())
    hook(env, "opened", sha=SAME)
    assert hook(env, "reopened", updated=LATER, sha=OTHER).endswith("automatic review queued")
    assert len(reviews(env)) == 2


def set_running(e: ReviewEnv, review_id: uuid.UUID, head_sha: str | None) -> None:
    with e.factory() as db:
        now = datetime.now(UTC)
        db.execute(
            update(PullRequestReview)
            .where(PullRequestReview.id == review_id)
            .values(status="running", started_at=now, heartbeat_at=now, head_sha=head_sha)
        )
        db.commit()


@pytest.mark.parametrize("action", ["synchronize", "reopened", "ready_for_review"])
def test_a_review_running_on_the_newest_commit_is_left_alone(env: ReviewEnv, action: str) -> None:
    switch(env, True)
    set_running(env, env.request().review.id, SAME)
    assert hook(env, action, updated=LATER, sha=SAME).endswith("not needed (active)")
    [only] = reviews(env)
    assert only.status == "running" and only.pr_updated_at is not None
    later = datetime(2026, 11, 3, tzinfo=UTC)
    assert only.pr_updated_at.replace(tzinfo=UTC) == later  # so it isn't shown as out of date


@pytest.mark.parametrize("action", ["synchronize", "reopened", "ready_for_review"])
def test_a_review_running_on_an_older_commit_is_replaced(env: ReviewEnv, action: str) -> None:
    """Commits can also arrive while a pull request is closed or a draft, where they are skipped."""
    switch(env, True)
    set_running(env, env.request().review.id, SAME)
    env.script(review_json())
    assert hook(env, action, updated=LATER, sha=OTHER).endswith("automatic review queued")
    assert sorted(r.status for r in reviews(env)) == ["cancelled", "ready"]


def test_a_push_in_the_same_second_is_still_reviewed(env: ReviewEnv) -> None:
    """GitHub's updated_at has one-second steps, so the commit decides, not the time."""
    switch(env, True)
    env.script(review_json(), review_json())
    hook(env, "opened", sha=SAME)
    assert hook(env, "synchronize", sha=OTHER).endswith("automatic review queued")
    assert len(reviews(env)) == 2


def test_the_commit_is_saved_before_the_model_is_called(env: ReviewEnv) -> None:
    """So an event that arrives during the model call can tell which code is being reviewed."""
    env.script(LLMAuthError("no"))
    assert env.run() == "failed"
    assert env.review().head_sha == SAME


def test_the_commit_is_saved_before_the_changed_files_are_read(env: ReviewEnv) -> None:
    """Reading a large pull request's files takes several GitHub requests."""
    env.fake.fail["/pulls/1/files"] = (404, {})
    assert env.run() == "failed"
    assert env.review().head_sha == SAME


# ---------- events out of order or at the same time ----------


def test_a_late_event_neither_rewinds_the_pull_request_nor_repeats_the_review(env: ReviewEnv) -> None:
    switch(env, True)
    env.script(review_json(), review_json())
    hook(env, "synchronize", updated=LATER, sha=SAME, title="Newest title")
    assert hook(env, "synchronize", sha=OTHER, title="Older title").endswith(
        "automatic review skipped: late event"
    )
    assert len(reviews(env)) == 1
    with env.factory() as db:
        pr = db.get(PullRequest, env.prs[1])
        assert pr is not None and pr.title == "Newest title"


def test_a_late_event_does_not_use_timestamp_fallback(env: ReviewEnv) -> None:
    switch(env, True)
    hook(env, "opened", sha=SAME)
    assert hook(env, "labeled", updated=LATER).endswith("pull request recorded")
    assert hook(env, "synchronize", sha=OTHER).endswith(
        "automatic review skipped: late event"
    )
    assert len(reviews(env)) == 1


def test_a_new_commit_is_reviewed_when_a_label_event_overtakes_its_own(env: ReviewEnv) -> None:
    """Only the label event, which starts no review, brought the new commit in time."""
    switch(env, True)
    env.script(review_json(), review_json())
    hook(env, "opened", sha=SAME)
    hook(env, "labeled", updated=LATER, sha=OTHER)
    assert hook(env, "synchronize", sha=OTHER).endswith("automatic review queued")
    assert len(reviews(env)) == 2


def test_an_opened_event_that_arrives_late_still_starts_the_review(env: ReviewEnv) -> None:
    switch(env, True)
    hook(env, "labeled", updated=LATER)
    env.script(review_json())
    assert hook(env, "opened", sha=SAME).endswith("automatic review queued")


@pytest.mark.skipif(not ON_POSTGRES, reason="needs real concurrent connections (PostgreSQL)")
def test_two_events_for_a_new_pull_request_at_once_are_both_recorded(env: ReviewEnv) -> None:
    payload = {
        "installation": {"id": INSTALLATION_ID},
        "repository": REPO_PAYLOAD,
        "pull_request": make_pr(77),
    }

    def second() -> str:
        with env.factory() as db:
            outcome = process_event(db, "pull_request", {**payload, "action": "opened"}, print)
            db.commit()
            return outcome

    with env.factory() as first, ThreadPoolExecutor(max_workers=1) as pool:
        process_event(first, "pull_request", {**payload, "action": "labeled"}, print)
        first.flush()
        waiting = pool.submit(second)
        with pytest.raises(TimeoutError):
            waiting.result(timeout=1)
        first.commit()
        assert waiting.result(timeout=10) == "pull request recorded"


@pytest.mark.skipif(not ON_POSTGRES, reason="needs real concurrent connections (PostgreSQL)")
def test_a_click_and_an_event_at_once_start_one_review(env: ReviewEnv) -> None:
    with env.factory() as event, ThreadPoolExecutor(max_workers=1) as pool:
        pr = event.get(PullRequest, env.prs[1])
        assert pr is not None
        assert request_review(event, pr, None, automatic=True, commit=False).outcome == "created"
        click = pool.submit(lambda: env.request().outcome)
        with pytest.raises(TimeoutError):
            click.result(timeout=1)
        event.commit()
        assert click.result(timeout=10) == "active"
    assert len(reviews(env)) == 1


def test_new_commits_replace_a_review_still_running_on_the_old_ones(env: ReviewEnv) -> None:
    switch(env, True)
    old = env.request().review  # reserved for the old code...
    with env.factory() as db:  # ...and running
        db.execute(
            update(PullRequestReview)
            .where(PullRequestReview.id == old.id)
            .values(status="running", started_at=datetime.now(UTC), heartbeat_at=datetime.now(UTC))
        )
        db.commit()
    env.script(review_json())
    assert hook(env, "synchronize", updated=LATER).endswith("automatic review queued")
    first, second = reviews(env)
    assert first.id == old.id and first.status == "cancelled"
    assert second.status == "ready" and second.automatic
    [entry] = [
        e for e in audit_entries(env.client, env.world.owner, env.world.org_id)
        if e["action"] == "review.auto_requested"
    ]  # fmt: skip
    assert entry["details"]["replaced"] is True


def test_a_review_still_waiting_in_the_queue_is_left_to_read_the_new_code(env: ReviewEnv) -> None:
    switch(env, True)
    waiting = env.request().review  # queued, not started
    assert hook(env, "synchronize", updated=LATER).endswith("automatic review already waiting")
    [only] = reviews(env)
    assert only.id == waiting.id and only.status == "queued"
    assert only.pr_updated_at is not None
    later = datetime(2026, 11, 3, tzinfo=UTC)
    assert only.pr_updated_at.replace(tzinfo=UTC) == later  # so it isn't shown as out of date


def test_a_review_stuck_in_the_queue_does_not_block_a_new_one(env: ReviewEnv) -> None:
    switch(env, True)
    stuck = env.request().review
    with env.factory() as db:
        db.execute(
            update(PullRequestReview)
            .where(PullRequestReview.id == stuck.id)
            .values(queued_at=datetime.now(UTC) - timedelta(hours=2))
        )
        db.commit()
    env.script(review_json())
    assert hook(env, "synchronize", updated=LATER).endswith("automatic review queued")
    assert len(reviews(env)) == 2


# ---------- limits and failures ----------


def test_the_workspace_daily_cap_applies_and_the_event_is_still_recorded(
    env: ReviewEnv, session_factory: sessionmaker[Session]
) -> None:
    use(env, ai_org_daily_request_limit=1)
    switch(env, True)
    env.script(review_json())
    hook(env, "opened")
    assert hook(env, "synchronize", updated=LATER).endswith("skipped: daily AI cap reached")
    assert len(reviews(env)) == 1
    with session_factory() as db:
        assert db.scalar(select(func.count()).select_from(WebhookDelivery)) == 2
    autos = [
        e for e in audit_entries(env.client, env.world.owner, env.world.org_id)
        if e["action"] == "review.auto_requested"
    ]  # fmt: skip
    assert len(autos) == 1  # the refused one left no record


def test_a_refusal_also_undoes_the_replacement_of_a_running_review(env: ReviewEnv) -> None:
    use(env, ai_org_daily_request_limit=1)
    switch(env, True)
    env.script(review_json())
    hook(env, "opened")  # uses the day's one request
    first = reviews(env)[0]
    with env.factory() as db:
        db.execute(
            update(PullRequestReview)
            .where(PullRequestReview.id == first.id)
            .values(status="running", heartbeat_at=datetime.now(UTC))
        )
        db.commit()
    assert hook(env, "synchronize", updated=LATER).endswith("skipped: daily AI cap reached")
    [still] = reviews(env)
    assert still.status == "running"  # not cancelled for a review that never started


def test_nothing_starts_while_ai_is_not_set_up(env: ReviewEnv) -> None:
    use(env, gemini_api_key=None)
    switch(env, True)
    assert hook(env, "opened").endswith("skipped: AI is not set up")
    assert reviews(env) == []


def test_a_job_queue_that_is_down_leaves_a_failed_review_not_a_stuck_one(
    env: ReviewEnv, monkeypatch: pytest.MonkeyPatch
) -> None:
    from kombu.exceptions import OperationalError

    class Down:
        name = "down"

        def apply_async(self, *a: Any, **k: Any) -> None:
            raise OperationalError("Connection refused")

    use(env, job_backend="celery")
    monkeypatch.setattr(tasks, "review_pull_request", Down())
    switch(env, True)
    assert hook(env, "opened").endswith("automatic review queued")  # GitHub still gets a 200
    [review] = reviews(env)
    assert review.status == "failed" and review.error and "Redis" in review.error


def test_ai_keys_never_reach_the_switch_or_the_delivery_outcome(env: ReviewEnv) -> None:
    use(env, gemini_api_key=SecretStr("sk-live-secret-value"))
    res = switch(env, True)
    env.script(review_json())
    outcome = hook(env, "opened")
    assert "sk-live" not in res.text and "sk-live" not in outcome
