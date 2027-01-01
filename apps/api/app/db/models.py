import uuid
from datetime import UTC, datetime

from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    false,
    func,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.session import Base


class User(Base):
    """Profile mirror of a Supabase Auth user. The id is the Supabase user id (JWT `sub`)."""

    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True)
    email: Mapped[str] = mapped_column(String(320), unique=True)
    display_name: Mapped[str | None] = mapped_column(String(200))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class DeletedAccount(Base):
    """The id of an account that was deleted, kept for a few days (app.services.accounts)."""

    __tablename__ = "deleted_accounts"

    user_id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True)
    deleted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class Organization(Base):
    __tablename__ = "organizations"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(80))
    slug: Mapped[str] = mapped_column(String(100), unique=True)
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Membership(Base):
    __tablename__ = "memberships"
    __table_args__ = (
        CheckConstraint("role IN ('viewer', 'member', 'admin', 'owner')", name="role_valid"),
    )

    org_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("organizations.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    role: Mapped[str] = mapped_column(String(16))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    user: Mapped[User] = relationship(lazy="joined")


class Team(Base):
    __tablename__ = "teams"
    __table_args__ = (UniqueConstraint("org_id", "name", name="uq_teams_org_id_name"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    org_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("organizations.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(80))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class TeamMember(Base):
    __tablename__ = "team_members"

    team_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("teams.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    user: Mapped[User] = relationship(lazy="joined")


class GithubConnectRequest(Base):
    """An admin clicked "Connect GitHub" for an org. Matched to the install callback, single use."""

    __tablename__ = "github_connect_requests"

    nonce: Mapped[str] = mapped_column(String(64), primary_key=True)
    org_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("organizations.id", ondelete="CASCADE"), index=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("users.id", ondelete="CASCADE"))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class GithubInstallation(Base):
    __tablename__ = "github_installations"
    __table_args__ = (
        CheckConstraint("sync_status IN ('idle', 'running', 'failed')", name="sync_status_valid"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    org_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("organizations.id", ondelete="CASCADE"), index=True
    )
    installation_id: Mapped[int] = mapped_column(BigInteger, unique=True)
    account_id: Mapped[int] = mapped_column(BigInteger)
    account_login: Mapped[str] = mapped_column(String(100))
    account_type: Mapped[str] = mapped_column(String(20))
    repository_selection: Mapped[str] = mapped_column(String(10), default="all")
    suspended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    sync_status: Mapped[str] = mapped_column(String(10), default="idle", server_default="idle")
    sync_started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    sync_error: Mapped[str | None] = mapped_column(String(500))
    connected_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Repository(Base):
    __tablename__ = "repositories"
    __table_args__ = (
        UniqueConstraint(
            "installation_id", "github_id", name="uq_repositories_installation_id_github_id"
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    installation_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("github_installations.id", ondelete="CASCADE"), index=True
    )
    github_id: Mapped[int] = mapped_column(BigInteger)
    full_name: Mapped[str] = mapped_column(String(200))
    name: Mapped[str] = mapped_column(String(100))
    owner_login: Mapped[str] = mapped_column(String(100))
    private: Mapped[bool] = mapped_column(Boolean, default=False)
    archived: Mapped[bool] = mapped_column(Boolean, default=False)
    default_branch: Mapped[str | None] = mapped_column(String(100))
    description: Mapped[str | None] = mapped_column(String(500))
    html_url: Mapped[str] = mapped_column(String(300))
    language: Mapped[str | None] = mapped_column(String(50))
    pushed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Review new and updated pull requests without anyone asking (docs/REVIEWS.md). Admins turn it
    # on; GitHub syncs never touch it.
    auto_review: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    # Let members post the merge brief as a comment on GitHub. Admins turn it on.
    brief_comments: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class PullRequest(Base):
    __tablename__ = "pull_requests"
    __table_args__ = (
        UniqueConstraint("repo_id", "number", name="uq_pull_requests_repo_id_number"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    repo_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("repositories.id", ondelete="CASCADE"), index=True
    )
    number: Mapped[int] = mapped_column(Integer)
    title: Mapped[str] = mapped_column(String(300))
    state: Mapped[str] = mapped_column(String(10))
    draft: Mapped[bool] = mapped_column(Boolean, default=False)
    merged: Mapped[bool] = mapped_column(Boolean, default=False)
    head_sha: Mapped[str | None] = mapped_column(String(40))  # newest commit GitHub told us of
    author_login: Mapped[str | None] = mapped_column(String(100))
    html_url: Mapped[str] = mapped_column(String(300))
    gh_created_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    gh_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    gh_closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Our one comment on GitHub (the merge brief), and since when someone has been posting it.
    brief_comment_id: Mapped[int | None] = mapped_column(BigInteger)
    brief_commented_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    brief_claimed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Issue(Base):
    __tablename__ = "issues"
    __table_args__ = (UniqueConstraint("repo_id", "number", name="uq_issues_repo_id_number"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    repo_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("repositories.id", ondelete="CASCADE"), index=True
    )
    number: Mapped[int] = mapped_column(Integer)
    title: Mapped[str] = mapped_column(String(300))
    state: Mapped[str] = mapped_column(String(10))
    author_login: Mapped[str | None] = mapped_column(String(100))
    html_url: Mapped[str] = mapped_column(String(300))
    comments: Mapped[int] = mapped_column(Integer, default=0)
    gh_created_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    gh_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    gh_closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Commit(Base):
    __tablename__ = "commits"
    __table_args__ = (UniqueConstraint("repo_id", "sha", name="uq_commits_repo_id_sha"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    repo_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("repositories.id", ondelete="CASCADE"), index=True
    )
    sha: Mapped[str] = mapped_column(String(40))
    message_headline: Mapped[str] = mapped_column(String(300))
    author_login: Mapped[str | None] = mapped_column(String(100))
    author_name: Mapped[str | None] = mapped_column(String(200))
    committed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    html_url: Mapped[str | None] = mapped_column(String(300))


class WorkflowRun(Base):
    __tablename__ = "workflow_runs"
    __table_args__ = (
        UniqueConstraint("repo_id", "run_id", name="uq_workflow_runs_repo_id_run_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    repo_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("repositories.id", ondelete="CASCADE"), index=True
    )
    run_id: Mapped[int] = mapped_column(BigInteger)
    name: Mapped[str | None] = mapped_column(String(200))
    event: Mapped[str | None] = mapped_column(String(40))
    status: Mapped[str | None] = mapped_column(String(20))
    conclusion: Mapped[str | None] = mapped_column(String(20))
    head_branch: Mapped[str | None] = mapped_column(String(200))
    head_sha: Mapped[str | None] = mapped_column(String(40))
    run_number: Mapped[int | None] = mapped_column(Integer)
    html_url: Mapped[str | None] = mapped_column(String(300))
    gh_created_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    gh_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class WebhookDelivery(Base):
    """Processed webhook ids, so a redelivered webhook is not applied twice: GitHub delivery ids,
    and Paddle event ids prefixed `paddle:`."""

    __tablename__ = "webhook_deliveries"

    delivery_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    event: Mapped[str] = mapped_column(String(50))
    received_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), index=True
    )


class LlmUsage(Base):
    """One row per AI operation: who used it, which model, how many tokens. Never the prompt
    or the reply, so usage tracking can't leak repository code."""

    __tablename__ = "llm_usage"
    __table_args__ = (
        CheckConstraint("status IN ('ok', 'error')", name="status_valid"),
        Index("ix_llm_usage_org_id_created_at", "org_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    org_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("organizations.id", ondelete="CASCADE")
    )
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL")
    )
    provider: Mapped[str] = mapped_column(String(20))
    model: Mapped[str] = mapped_column(String(100))
    operation: Mapped[str] = mapped_column(String(20))  # generate | structured | tools | embed
    feature: Mapped[str] = mapped_column(String(50))
    status: Mapped[str] = mapped_column(String(10))
    error_code: Mapped[str | None] = mapped_column(String(30))
    input_tokens: Mapped[int] = mapped_column(Integer, default=0)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0)
    calls: Mapped[int] = mapped_column(Integer, default=1)  # provider calls, retries included
    latency_ms: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())



TASK_KINDS = ("issue_plan", "test_draft", "doc_draft")


class AiTask(Base):
    """One issue plan, test draft or documentation draft that someone ran: what, on what, by whom,
    when, and how it went. Never the plan or the draft itself (those are not stored), never code,
    prompts or replies. `error` is only ever the API's own message for the failure."""

    __tablename__ = "ai_tasks"
    __table_args__ = (
        CheckConstraint(
            "kind IN ('issue_plan', 'test_draft', 'doc_draft')", name="kind_valid"
        ),
        CheckConstraint("status IN ('done', 'failed')", name="status_valid"),
        Index("ix_ai_tasks_org_id_created_at", "org_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    org_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("organizations.id", ondelete="CASCADE")
    )
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL")
    )
    kind: Mapped[str] = mapped_column(String(20))
    # Kept when the repository is removed, so the history still says where a task ran.
    repository_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("repositories.id", ondelete="SET NULL")
    )
    repository: Mapped[str] = mapped_column(String(200))
    path: Mapped[str | None] = mapped_column(String(1000))  # drafts
    issue_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("issues.id", ondelete="SET NULL")
    )
    issue_number: Mapped[int | None] = mapped_column(Integer)  # plans
    status: Mapped[str] = mapped_column(String(10))
    error: Mapped[str | None] = mapped_column(String(300))
    confidence: Mapped[str | None] = mapped_column(String(10))
    items: Mapped[int | None] = mapped_column(Integer)  # plan steps, test cases or doc entries
    model: Mapped[str | None] = mapped_column(String(100))
    input_tokens: Mapped[int] = mapped_column(Integer, default=0)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0)
    duration_ms: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC), server_default=func.now()
    )


# ---------- code indexing ----------

# The pgvector column size is fixed by migration 0005. EMBEDDING_DIMENSIONS must match it,
# so changing the size later means a new migration plus re-indexing every repository.
EMBEDDING_COLUMN_DIMENSIONS = 768
_EmbeddingType = Vector(EMBEDDING_COLUMN_DIMENSIONS).with_variant(JSON(), "sqlite")


class RepositoryIndex(Base):
    """Indexing state of one repository. No row means it was never indexed."""

    __tablename__ = "repository_indexes"
    __table_args__ = (
        CheckConstraint(
            "status IN ('queued', 'running', 'ready', 'mapped', 'failed', 'cancelled')",
            name="status_valid",
        ),
    )

    repo_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("repositories.id", ondelete="CASCADE"), primary_key=True
    )
    # ready: the map and the AI search index are both done; mapped: only the map was built
    status: Mapped[str] = mapped_column(String(10))
    run_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)  # identifies the job that owns it
    requested_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL")
    )
    queued_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    heartbeat_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    commit_sha: Mapped[str | None] = mapped_column(String(40))  # last fully indexed commit
    embedding_model: Mapped[str | None] = mapped_column(String(100))
    files_indexed: Mapped[int] = mapped_column(Integer, default=0)
    files_skipped: Mapped[int] = mapped_column(Integer, default=0)
    chunks_total: Mapped[int] = mapped_column(Integer, default=0)
    chunks_skipped: Mapped[int] = mapped_column(Integer, default=0)  # looked like secrets
    error: Mapped[str | None] = mapped_column(String(500))
    # The dependency map (mapped_files and code_imports). It is built without AI, before the AI
    # search index, so it can be newer than `commit_sha`. mapped_at stays empty until a whole map
    # has been saved.
    map_commit_sha: Mapped[str | None] = mapped_column(String(40))
    mapped_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    files_mapped: Mapped[int] = mapped_column(Integer, default=0, server_default="0")


class MappedFile(Base):
    """One file of the dependency map: every file the index rules let in, whether or not it could
    be embedded for AI search. Its import statements are in `code_imports`."""

    __tablename__ = "mapped_files"

    repo_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("repositories.id", ondelete="CASCADE"), primary_key=True
    )
    path: Mapped[str] = mapped_column(String(500), primary_key=True)


class IndexedFile(Base):
    """What we last embedded per file for AI search, so an unchanged file is never sent twice."""

    __tablename__ = "indexed_files"

    repo_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("repositories.id", ondelete="CASCADE"), primary_key=True
    )
    path: Mapped[str] = mapped_column(String(500), primary_key=True)
    content_hash: Mapped[str] = mapped_column(String(64))
    chunk_count: Mapped[int] = mapped_column(Integer, default=0)
    chunks_skipped: Mapped[int] = mapped_column(Integer, default=0)  # looked like secrets
    # No longer used: imports are read for the whole map at once (MappedFile). Kept so a worker of
    # the previous version still works while a deploy is going on.
    relations_version: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    # The commit this file's chunks were read at, so a citation links to the lines it quotes even
    # after the branch moves on. None for files indexed before this was recorded.
    commit_sha: Mapped[str | None] = mapped_column(String(40))


class CodeChunk(Base):
    """A piece of source code plus its embedding. Holds repository content: it is removed
    with the repository, and only ever returned to members of the owning organization."""

    __tablename__ = "code_chunks"
    __table_args__ = (
        Index("ix_code_chunks_repo_id_path", "repo_id", "path"),
        Index(
            "ix_code_chunks_embedding",
            "embedding",
            postgresql_using="hnsw",
            postgresql_with={"m": 16, "ef_construction": 64},
            postgresql_ops={"embedding": "vector_cosine_ops"},
        ).ddl_if(dialect="postgresql"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    repo_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("repositories.id", ondelete="CASCADE")
    )
    path: Mapped[str] = mapped_column(String(500))
    start_line: Mapped[int] = mapped_column(Integer)
    end_line: Mapped[int] = mapped_column(Integer)
    language: Mapped[str | None] = mapped_column(String(30))
    symbol: Mapped[str | None] = mapped_column(String(200))
    content: Mapped[str] = mapped_column(Text)
    embedding: Mapped[list[float]] = mapped_column(_EmbeddingType)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


# ---------- pull request reviews ----------



class CodeImport(Base):
    """One import statement found in a mapped file: the text written after `import` or `from`,
    never the code around it. Which file it points to is worked out when the graph is read (see
    app/services/indexing/graph.py), because adding or deleting a file changes what an older
    import means. Removed with the repository; only returned to members of the owning organization.
    """

    __tablename__ = "code_imports"
    __table_args__ = (Index("ix_code_imports_repo_id_path", "repo_id", "path"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    repo_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("repositories.id", ondelete="CASCADE")
    )
    path: Mapped[str] = mapped_column(String(500))  # the file that imports
    spec: Mapped[str] = mapped_column(String(300))  # e.g. "app.db.models", ".utils", "./api"
    names: Mapped[str | None] = mapped_column(String(500))  # python: "a,b" in `from x import a, b`
    line: Mapped[int] = mapped_column(Integer)
    language: Mapped[str] = mapped_column(String(30))

class PullRequestReview(Base):
    """One AI review of one pull request. Nothing here is ever posted to GitHub."""

    __tablename__ = "pull_request_reviews"
    __table_args__ = (
        CheckConstraint(
            "status IN ('queued', 'running', 'ready', 'failed', 'cancelled')", name="status_valid"
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    pr_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("pull_requests.id", ondelete="CASCADE"), index=True
    )
    requested_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL")
    )
    # Started by a GitHub event on a repository with automatic reviews on, not by a person.
    automatic: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    status: Mapped[str] = mapped_column(String(10))
    run_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)  # identifies the job that owns it
    queued_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    heartbeat_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    pr_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))  # when asked
    head_sha: Mapped[str | None] = mapped_column(String(40))
    model: Mapped[str | None] = mapped_column(String(100))
    summary: Mapped[str | None] = mapped_column(Text)
    risk: Mapped[str | None] = mapped_column(String(10))
    notes: Mapped[str | None] = mapped_column(String(1500))  # what was and wasn't reviewed
    files_total: Mapped[int] = mapped_column(Integer, default=0)
    files_reviewed: Mapped[int] = mapped_column(Integer, default=0)
    input_tokens: Mapped[int] = mapped_column(Integer, default=0)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0)
    error: Mapped[str | None] = mapped_column(String(500))


class ReviewFinding(Base):
    __tablename__ = "review_findings"
    __table_args__ = (
        CheckConstraint(
            "severity IN ('critical', 'high', 'medium', 'low', 'info')", name="severity_valid"
        ),
        CheckConstraint("confidence IN ('high', 'medium', 'low')", name="confidence_valid"),
        CheckConstraint("origin IN ('ai', 'scan')", name="origin_valid"),
        CheckConstraint("status IN ('open', 'dismissed')", name="status_valid"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    review_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("pull_request_reviews.id", ondelete="CASCADE"), index=True
    )
    file_path: Mapped[str] = mapped_column(String(500))
    start_line: Mapped[int] = mapped_column(Integer, default=0)  # 0 = the whole file
    end_line: Mapped[int] = mapped_column(Integer, default=0)
    category: Mapped[str] = mapped_column(String(20))
    severity: Mapped[str] = mapped_column(String(10))
    confidence: Mapped[str] = mapped_column(String(10))
    title: Mapped[str] = mapped_column(String(200))
    explanation: Mapped[str] = mapped_column(Text)
    suggestion: Mapped[str] = mapped_column(Text, default="")
    origin: Mapped[str] = mapped_column(String(5))  # ai = the model, scan = the credential scanner
    status: Mapped[str] = mapped_column(String(10), default="open")


CI_CATEGORIES = (
    "test_failure",
    "build_error",
    "lint_or_types",
    "dependency",
    "configuration",
    "infrastructure",
    "flaky_or_timeout",
    "unknown",
)


class CiAnalysis(Base):
    """One AI analysis of one failed workflow run. Nothing here is ever posted to GitHub, and
    the logs themselves are not stored: only the verified short quotes that back the answer."""

    __tablename__ = "ci_analyses"
    __table_args__ = (
        CheckConstraint(
            "status IN ('queued', 'running', 'ready', 'failed', 'cancelled')", name="status_valid"
        ),
        CheckConstraint(
            "category IS NULL OR category IN ("
            + ", ".join(f"'{c}'" for c in CI_CATEGORIES)
            + ")",
            name="category_valid",
        ),
        CheckConstraint(
            "confidence IS NULL OR confidence IN ('high', 'medium', 'low')",
            name="confidence_valid",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    workflow_run_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("workflow_runs.id", ondelete="CASCADE"), index=True
    )
    requested_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL")
    )
    status: Mapped[str] = mapped_column(String(10))
    run_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)  # identifies the job that owns it
    queued_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    heartbeat_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    run_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))  # when asked
    head_sha: Mapped[str | None] = mapped_column(String(40))
    model: Mapped[str | None] = mapped_column(String(100))
    summary: Mapped[str | None] = mapped_column(Text)
    category: Mapped[str | None] = mapped_column(String(20))
    confidence: Mapped[str | None] = mapped_column(String(10))
    likely_cause: Mapped[str | None] = mapped_column(Text)
    suggested_fix: Mapped[str | None] = mapped_column(Text)
    failed_steps: Mapped[list[dict[str, str | None]] | None] = mapped_column(JSON)
    evidence: Mapped[list[dict[str, str]] | None] = mapped_column(JSON)
    notes: Mapped[str | None] = mapped_column(String(1500))  # what was and wasn't read
    jobs_total: Mapped[int] = mapped_column(Integer, default=0)
    jobs_analyzed: Mapped[int] = mapped_column(Integer, default=0)
    input_tokens: Mapped[int] = mapped_column(Integer, default=0)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0)
    error: Mapped[str | None] = mapped_column(String(500))


class Conversation(Base):
    """A saved thread of questions about the organization's code. Private to the person who
    started it: other members, admins included, never see it."""

    __tablename__ = "conversations"
    __table_args__ = (
        Index("ix_conversations_org_id_user_id_updated_at", "org_id", "user_id", "updated_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    org_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("organizations.id", ondelete="CASCADE")
    )
    user_id: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("users.id", ondelete="CASCADE"))
    repo_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("repositories.id", ondelete="SET NULL")
    )  # the repository the questions are about; null = all indexed repositories
    title: Mapped[str] = mapped_column(String(120))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class ConversationMessage(Base):
    __tablename__ = "conversation_messages"
    __table_args__ = (
        CheckConstraint("role IN ('user', 'assistant')", name="role_valid"),
        Index(
            "ix_conversation_messages_conversation_id_created_at", "conversation_id", "created_at"
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    conversation_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("conversations.id", ondelete="CASCADE")
    )
    role: Mapped[str] = mapped_column(String(10))
    content: Mapped[str] = mapped_column(Text)
    # assistant messages only: the answer's checked citations and how sure the model was
    citations: Mapped[list[dict[str, object]] | None] = mapped_column(JSON)
    confidence: Mapped[str | None] = mapped_column(String(10))
    missing_context: Mapped[str | None] = mapped_column(Text)
    sources_considered: Mapped[int | None] = mapped_column(Integer)
    model: Mapped[str | None] = mapped_column(String(100))
    input_tokens: Mapped[int] = mapped_column(Integer, default=0)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


# ---------- limits and audit ----------


class RateCounter(Base):
    """How many times something happened inside one time window, e.g. one person's questions in
    this minute. Rows are bumped with a single atomic upsert (see services/limits.py), so
    concurrent requests can't slip past a limit. Old windows are deleted as new ones are written."""

    __tablename__ = "rate_counters"

    key: Mapped[str] = mapped_column(String(200), primary_key=True)
    window: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=False)
    count: Mapped[int] = mapped_column(Integer, default=0)


class AuditLog(Base):
    """Who did what in an organization. Written in the same transaction as the action itself, so
    there is no action without a record. Append-only: no route edits or deletes a row. It never
    holds tokens, prompts, replies or code. Deleting an organization deletes its audit rows too."""

    __tablename__ = "audit_logs"
    __table_args__ = (Index("ix_audit_logs_org_id_created_at", "org_id", "created_at"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    org_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("organizations.id", ondelete="CASCADE")
    )
    actor_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL")
    )
    action: Mapped[str] = mapped_column(String(60))  # e.g. "member.role_changed"
    target_type: Mapped[str | None] = mapped_column(String(40))
    target_id: Mapped[str | None] = mapped_column(String(64))
    details: Mapped[dict[str, object] | None] = mapped_column(JSON)
    request_id: Mapped[str | None] = mapped_column(String(64))  # matches the API log lines
    # Set in Python as well, so rows written in one request keep their order to the microsecond.
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC), server_default=func.now()
    )


# ---------- workspace AI keys ----------


class AiKey(Base):
    """A workspace's own key for one AI provider (docs/AI.md). The key is stored encrypted
    (app.core.secrets) and bound to this workspace and provider; no route ever returns it."""

    __tablename__ = "ai_keys"
    __table_args__ = (
        CheckConstraint(
            "provider IN ('gemini', 'anthropic', 'groq', 'openrouter')", name="provider_valid"
        ),
        UniqueConstraint("org_id", "provider", name="uq_ai_keys_org_id_provider"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    org_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("organizations.id", ondelete="CASCADE")
    )
    provider: Mapped[str] = mapped_column(String(20))
    model: Mapped[str] = mapped_column(String(100))
    encrypted_key: Mapped[str] = mapped_column(Text)
    position: Mapped[int] = mapped_column(Integer)  # lowest first; the others are fallbacks
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC), server_default=func.now()
    )


# ---------- billing ----------


class Subscription(Base):
    """A workspace's paid plan, as Paddle last reported it (docs/BILLING.md). Written only by
    verified Paddle webhooks. No row means Free. Never holds card or payment details."""

    __tablename__ = "subscriptions"
    __table_args__ = (
        CheckConstraint("plan IN ('starter', 'team')", name="plan_valid"),
        CheckConstraint("interval IN ('month', 'year')", name="interval_valid"),
    )

    org_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("organizations.id", ondelete="CASCADE"), primary_key=True
    )
    provider: Mapped[str] = mapped_column(String(20), default="paddle")
    customer_id: Mapped[str] = mapped_column(String(64))  # ctm_...
    subscription_id: Mapped[str] = mapped_column(String(64), unique=True)  # sub_...
    plan: Mapped[str] = mapped_column(String(20))
    interval: Mapped[str] = mapped_column(String(10))
    status: Mapped[str] = mapped_column(String(20))  # Paddle's: active, past_due, canceled, ...
    current_period_ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    cancel_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))  # scheduled
    # When the newest event applied to this row happened: an older event arriving late is ignored.
    event_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC), server_default=func.now()
    )


class Invitation(Base):
    """An invitation to join a workspace (docs/INVITATIONS.md). Only the SHA-256 of the link's
    secret is stored, so the table can't be used to join. At most one pending invitation per
    workspace and email: inviting again replaces its link."""

    __tablename__ = "invitations"
    __table_args__ = (
        CheckConstraint("role IN ('viewer', 'member', 'admin', 'owner')", name="role_valid"),
        Index(
            "uq_invitations_pending_email",
            "org_id",
            "email",
            unique=True,
            postgresql_where=text("accepted_at IS NULL AND revoked_at IS NULL"),
            sqlite_where=text("accepted_at IS NULL AND revoked_at IS NULL"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    org_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("organizations.id", ondelete="CASCADE"), index=True
    )
    email: Mapped[str] = mapped_column(String(320))  # lower case, as sign-in stores it
    role: Mapped[str] = mapped_column(String(16))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)  # hex SHA-256
    invited_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC), server_default=func.now()
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    accepted_by: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="SET NULL")
    )
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    inviter: Mapped[User | None] = relationship(foreign_keys=[invited_by], lazy="joined")
