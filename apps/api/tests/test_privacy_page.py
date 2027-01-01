"""The privacy page (`/privacy` in the web app) answers for every table.

A new table fails the first test until someone has decided which entry of the page covers it, and has changed
that entry if it doesn't yet. Facts about how long things are kept are checked against the settings."""

import re
from pathlib import Path

import app.db.models  # noqa: F401  (fills the metadata)
from app.core.config import Settings
from app.db.session import Base

PAGE = Path(__file__).resolve().parents[2] / "web" / "lib" / "privacy.ts"

COVERED_BY: dict[str, str] = {
    "users": "account",
    "deleted_accounts": "account",
    "organizations": "account",
    "memberships": "account",
    "teams": "account",
    "team_members": "account",
    "invitations": "account",
    "github_connect_requests": "github",
    "github_installations": "github",
    "repositories": "github",
    "pull_requests": "github",
    "issues": "github",
    "commits": "github",
    "workflow_runs": "github",
    "webhook_deliveries": "github",
    "repository_indexes": "code",
    "mapped_files": "code",
    "indexed_files": "code",
    "code_chunks": "code",
    "code_imports": "code",
    "pull_request_reviews": "results",
    "review_findings": "results",
    "ci_analyses": "results",
    "ai_tasks": "results",
    "conversations": "questions",
    "conversation_messages": "questions",
    "ai_keys": "keys",
    "audit_logs": "history",
    "llm_usage": "history",
    "rate_counters": "history",
}
# Empty on the live site. Before billing is switched on there, the page needs an entry for it, and for Paddle.
UNUSED = {"subscriptions"}


def test_every_table_is_covered_by_an_entry_of_the_page() -> None:
    tables = set(Base.metadata.tables)
    assert tables - UNUSED == set(COVERED_BY), "say on the privacy page what a new table keeps"
    entries = set(re.findall(r'^    id: "(\w+)"', PAGE.read_text(encoding="utf-8"), re.M))
    assert set(COVERED_BY.values()) <= entries


def test_it_says_how_long_a_github_event_is_remembered() -> None:
    days = Settings.model_fields["webhook_delivery_retention_days"].default
    assert f"arrived is kept for {days} days" in PAGE.read_text(encoding="utf-8")
