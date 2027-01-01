"""Tenant isolation enforced by the database (PostgreSQL row-level security).

The application scopes every query to the caller's organization. This module is the second lock: the
database itself refuses to show or change another organization's rows, so a route that forgets its
`WHERE org_id = ...` cannot leak.

How it works
------------
Every request (or background job) tells the database who it is acting for, through three settings
that last for one transaction only:

- `app.org_id`:  the organization the request works inside (set once membership is verified).
- `app.user_id`: the signed-in user (lets someone list their own organizations and memberships).
- `app.system`:  `on` where no single organization applies yet: a background job until it has
  claimed its work and found whose it is (then `act_for_org`), webhooks and migrations.

Each protected table has one policy that compares a row to those settings. A setting that was never
set reads as NULL, so a request that forgot to say who it is sees nothing (it fails closed).

Tables that carry no `org_id` of their own reach their organization through their parent
(a review finding belongs to a review, which belongs to a pull request, a repository, an
installation and finally an organization), so their policy asks "is my parent visible?".

What it does NOT do
-------------------
- It is not a defense against SQL injection: someone who can run arbitrary SQL can also set the
  settings. It defends against application bugs (a missing filter, a mixed-up id).
- It only applies to a database role that is neither a superuser nor `BYPASSRLS`. A superuser (the
  default user of the stock Docker image) skips every policy. Run the API as an unprivileged role,
  or set `DATABASE_ROLE`; `rls_status()` and `/health` tell you whether it is being enforced.
- System mode is left only where no single organization applies yet: a job claiming its row and
  finding out whose it is (`app.services.job_scope`), a GitHub webhook working out which
  installation an event is for, a person deleting their own account (`act_for_own_account`), AI
  usage records (written with an explicit `org_id`) and migrations. Indexing, reviews, CI analyses
  and GitHub syncs then act for their organization (`act_for_org`), so the policies apply to them as
  they do to a request.
"""

import uuid
from collections.abc import Iterable
from typing import Any, Literal

from sqlalchemy import Connection, event, text
from sqlalchemy.orm import Session

from app.db.session import Base

POLICY = "tenant_isolation"

# The three per-transaction settings. `true` as the last argument of current_setting means "NULL
# instead of an error when it was never set". Each is wrapped in a SELECT so PostgreSQL evaluates
# it once per query, not once per row.
_ORG = "(SELECT NULLIF(current_setting('app.org_id', true), '')::uuid)"
_USER = "(SELECT NULLIF(current_setting('app.user_id', true), '')::uuid)"
_SYSTEM = "((SELECT current_setting('app.system', true)) = 'on')"

# Tables with an `org_id` column of their own (some also let their owner see their own row).
_DIRECT: dict[str, str] = {
    "teams": f"org_id = {_ORG}",
    "github_installations": f"org_id = {_ORG}",
    "llm_usage": f"org_id = {_ORG}",
    "conversations": f"org_id = {_ORG}",
    "audit_logs": f"org_id = {_ORG}",
    "ai_tasks": f"org_id = {_ORG}",
    "subscriptions": f"org_id = {_ORG}",
    "ai_keys": f"org_id = {_ORG}",
    # Admins see their workspace's invitations; the invited person sees the ones sent to their
    # own email address, so they can accept before they are a member.
    "invitations": (f"org_id = {_ORG} OR email = (SELECT email FROM users WHERE id = {_USER})"),
    # A person sees the memberships of the organization they work inside, and always their own.
    "memberships": f"org_id = {_ORG} OR user_id = {_USER}",
    # The GitHub connect flow starts from the user, before an organization is chosen.
    "github_connect_requests": f"org_id = {_ORG} OR user_id = {_USER}",
    # An organization is visible to the one being worked in, to its creator, and to its members.
    "organizations": (
        f"id = {_ORG} OR created_by = {_USER} "
        f"OR id IN (SELECT org_id FROM memberships WHERE user_id = {_USER})"
    ),
}

# child table -> the parent whose visibility decides the child's.
_CHILD_OF: dict[str, str] = {
    "team_members": "teams",
    "repositories": "github_installations",
    "pull_requests": "repositories",
    "issues": "repositories",
    "commits": "repositories",
    "workflow_runs": "repositories",
    "repository_indexes": "repositories",
    "mapped_files": "repositories",
    "indexed_files": "repositories",
    "code_chunks": "repositories",
    "code_imports": "repositories",
    "pull_request_reviews": "pull_requests",
    "review_findings": "pull_request_reviews",
    "ci_analyses": "workflow_runs",
    "conversation_messages": "conversations",
}

# Every table must be in PROTECTED_TABLES or here, with the reason: adding a table forces the
# question "who may see these rows?" (a test fails until it is answered).
EXEMPT_TABLES: dict[str, str] = {
    "users": (
        "Identity, not organization data. Sign-in looks a user up by id before any organization "
        "is known, so it cannot depend on the organization setting."
    ),
    "deleted_accounts": (
        "Ids of deleted accounts, without a name or an organization. Sign-in looks there before "
        "any organization is known."
    ),
    "webhook_deliveries": (
        "A global table of GitHub delivery ids and Paddle event ids, used only to skip "
        "redelivered webhooks. No organization data."
    ),
    "rate_counters": (
        "Request counters keyed by an opaque string, for rate limits. No organization data."
    ),
}


def _fk_column(child: str, parent: str) -> str:
    """The column of `child` that points at `parent`, read from the models so it cannot drift."""
    columns = [
        fk.parent.name
        for fk in Base.metadata.tables[child].foreign_keys
        if fk.column.table.name == parent
    ]
    if len(columns) != 1:
        raise RuntimeError(
            f"{child} must have exactly one foreign key to {parent}, found {columns}"
        )
    return columns[0]


def _rules() -> dict[str, str]:
    from app.db import models  # noqa: F401  (the foreign keys are read from the loaded models)

    rules = dict(_DIRECT)
    for child, parent in _CHILD_OF.items():
        rules[child] = f"{_fk_column(child, parent)} IN (SELECT id FROM {parent})"
    return rules


PROTECTED_TABLES: dict[str, str] = {
    name: ("direct" if name in _DIRECT else f"through {_CHILD_OF[name]}")
    for name in [*_DIRECT, *_CHILD_OF]
}


def rls_statements(only: Iterable[str] | None = None) -> list[str]:
    """Idempotent SQL that turns isolation on. Safe to run again after a change to a rule.

    A migration must pass `only=` with the tables that existed when it was written: without it
    the statements cover every table the models know today, including ones a later migration
    creates, and the migration would fail on a fresh database."""
    wanted = None if only is None else set(only)
    statements: list[str] = []
    for table, rule in _rules().items():
        if wanted is not None and table not in wanted:
            continue
        expression = f"({rule}) OR {_SYSTEM}"
        statements += [
            f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY",
            # FORCE: the table's owner is bound by the policies too, not only other roles.
            f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY",
            f"DROP POLICY IF EXISTS {POLICY} ON {table}",
            f"CREATE POLICY {POLICY} ON {table} FOR ALL USING ({expression}) "
            f"WITH CHECK ({expression})",
        ]
    return statements


def rls_off_statements(only: Iterable[str] | None = None) -> list[str]:
    wanted = None if only is None else set(only)
    statements: list[str] = []
    for table in _rules():
        if wanted is not None and table not in wanted:
            continue
        statements += [
            f"DROP POLICY IF EXISTS {POLICY} ON {table}",
            f"ALTER TABLE {table} NO FORCE ROW LEVEL SECURITY",
            f"ALTER TABLE {table} DISABLE ROW LEVEL SECURITY",
        ]
    return statements


def apply_rls(connection: Connection) -> None:
    connection.exec_driver_sql("; ".join(rls_statements()))


# ---------- who is acting: the per-transaction settings ----------

_SET_CONTEXT = text(
    "SELECT set_config('app.org_id', :org, true), set_config('app.user_id', :usr, true), "
    "set_config('app.system', :sys, true)"
)


def _context_params(info: dict[Any, Any]) -> dict[str, str]:
    return {
        "org": str(info.get("org_id") or ""),
        "usr": str(info.get("user_id") or ""),
        "sys": "on" if info.get("system") else "",
    }


@event.listens_for(Session, "after_begin")
def _apply_context_to_new_transaction(
    session: Session, _transaction: Any, connection: Connection
) -> None:
    """Every transaction starts with the session's identity, so it survives each commit. The
    settings are transaction-local, so a pooled connection never carries one to its next user."""
    if connection.dialect.name != "postgresql":
        return
    info = session.info
    if not (info.get("org_id") or info.get("user_id") or info.get("system")):
        return
    connection.execute(_SET_CONTEXT, _context_params(info))


def _apply_now(db: Session) -> None:
    """Make a change to the session's identity count in the transaction already open."""
    if db.get_bind().dialect.name == "postgresql":
        db.execute(_SET_CONTEXT, _context_params(db.info))


def set_org(db: Session, org_id: uuid.UUID | str) -> None:
    """From here on this session acts inside one organization. Call it only after checking that
    the signed-in user is a member.

    It does not narrow a system-mode session: every policy is "(rule) OR system", so such a
    session would still see every organization. A background job uses `act_for_org` instead."""
    db.info["org_id"] = str(org_id)
    _apply_now(db)


def act_for_org(db: Session, org_id: uuid.UUID | str) -> None:
    """Narrow a session, including a system-mode one, to one organization for the rest of its
    life. A background job calls it once it has claimed its work and read, from a row it owns,
    which organization that work belongs to; after that the database shows and accepts only
    that organization's rows, as for a web request. Nothing turns system mode back on for this
    session (the session's factory is not changed)."""
    db.info.pop("system", None)
    db.info["org_id"] = str(org_id)
    _apply_now(db)


def set_user(db: Session, user_id: uuid.UUID | str) -> None:
    db.info["user_id"] = str(user_id)
    _apply_now(db)


def act_for_own_account(db: Session) -> None:
    """Let a request see every workspace its signed-in user is in, and whatever names them in those
    they left. Only for deleting one's own account (app.services.accounts), where every statement is
    limited to that one person."""
    db.info["system"] = True
    _apply_now(db)


# ---------- is it actually enforced? ----------

RlsStatus = Literal["enforced", "not_enforced", "not_applicable"]


def rls_status(db: Session) -> RlsStatus:
    """Whether the policies really apply to this connection. They do not for a superuser or a role
    with BYPASSRLS, and they do not exist before the migration has run."""
    if db.get_bind().dialect.name != "postgresql":
        return "not_applicable"
    bypasses = db.execute(
        text("SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user")
    ).scalar()
    forced = db.execute(
        text(
            "SELECT count(*) = :expected FROM pg_class "
            "WHERE relname = ANY(:tables) AND relkind = 'r' AND relforcerowsecurity"
        ),
        {"expected": len(PROTECTED_TABLES), "tables": list(PROTECTED_TABLES)},
    ).scalar()
    return "enforced" if (forced and not bypasses) else "not_enforced"
