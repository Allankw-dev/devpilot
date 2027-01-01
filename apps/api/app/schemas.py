import re
import uuid
from datetime import date as Date
from datetime import datetime
from typing import Annotated, Literal

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    SecretStr,
    StringConstraints,
)

from app.core.roles import Role

# Characters nobody types on purpose. NUL also makes PostgreSQL refuse the whole statement (a 500).
_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
# Direction overrides and isolates can make a name display differently from what it is ("trojan
# source"), for example in the audit log. Names are one line, so line breaks and tabs go too.
_NAME_UNSAFE = re.compile(r"[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]")


# For query-string filters (?q=, ?path=): one line, no control characters.
SINGLE_LINE = r"^[^\x00-\x1f\x7f]*$"


def _no_control_chars(value: str) -> str:
    if _CONTROL.search(value):
        raise ValueError("must not contain control characters")
    return value


def _safe_name(value: str) -> str:
    if _NAME_UNSAFE.search(value):
        raise ValueError("must not contain control or text-direction characters")
    return value


Name = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=2, max_length=80),
    AfterValidator(_safe_name),
]
# Free text a person types (a question, a search): line breaks and tabs are fine, control
# characters are not.
TypedText = AfterValidator(_no_control_chars)
Email = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True,
        to_lower=True,
        max_length=320,
        pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$",
    ),
]


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class UserOut(ORMModel):
    id: uuid.UUID
    email: str
    display_name: str | None


class OrgOut(ORMModel):
    id: uuid.UUID
    name: str
    slug: str
    created_at: datetime


class OrgWithRole(OrgOut):
    role: Role


class MeOut(BaseModel):
    user: UserOut
    organizations: list[OrgWithRole]


class WorkspaceRef(BaseModel):
    id: uuid.UUID
    name: str


class BlockedWorkspaceOut(WorkspaceRef):
    # only_owner: others are in it and nobody else could run it. paid_plan: it would go on costing.
    reason: Literal["only_owner", "paid_plan"]


class AccountDeletionOut(BaseModel):
    """What deleting your account would do to the workspaces you are in."""

    available: bool  # this server can do it
    deletes: list[WorkspaceRef]  # nobody else is in them
    leaves: list[WorkspaceRef]
    blocked: list[BlockedWorkspaceOut]  # to be settled first


class AccountDeletionIn(BaseModel):
    email: str = Field(min_length=3, max_length=320)  # your own, typed again


class OrgCreate(BaseModel):
    name: Name


class OrgUpdate(BaseModel):
    name: Name


class MemberOut(BaseModel):
    user_id: uuid.UUID
    email: str
    display_name: str | None
    role: Role
    joined_at: datetime


class AuditLogOut(BaseModel):
    id: uuid.UUID
    action: str  # e.g. "member.role_changed"
    actor_id: uuid.UUID | None  # None once that user's account is gone
    actor_email: str | None
    actor_name: str | None
    target_type: str | None
    target_id: str | None
    details: dict[str, object] | None
    request_id: str | None  # find the matching log lines with this
    created_at: datetime


TaskKind = Literal["issue_plan", "test_draft", "doc_draft"]


class TaskOut(BaseModel):
    """One plan or draft that ran. Never the plan or draft itself."""

    id: uuid.UUID
    kind: TaskKind
    status: Literal["done", "failed"]
    error: str | None  # the API's own message, when it failed
    repository_id: uuid.UUID | None  # None once the repository was removed
    repository: str
    path: str | None  # drafts
    issue_id: uuid.UUID | None  # plans; None once the issue was removed
    issue_number: int | None
    issue_title: str | None  # the issue's current title, when it still exists
    user_id: uuid.UUID | None
    user_name: str | None
    user_email: str | None
    confidence: str | None
    items: int | None  # plan steps, test cases or doc entries
    model: str | None
    input_tokens: int
    output_tokens: int
    duration_ms: int
    created_at: datetime


class TaskPage(BaseModel):
    items: list[TaskOut]
    next_before: uuid.UUID | None  # pass as `before` to get the next, older page


class AuditLogPage(BaseModel):
    items: list[AuditLogOut]
    next_before: uuid.UUID | None  # pass as `before` to get the next, older page


class InvitationCreate(BaseModel):
    email: Email
    role: Role = Role.member


class InvitationOut(BaseModel):
    id: uuid.UUID
    email: str
    role: Role
    invited_by: str | None  # the inviter's name or email; None if they were removed
    created_at: datetime
    expires_at: datetime
    expired: bool


class InvitationCreated(BaseModel):
    invitation: InvitationOut
    # The link to share. Shown once: only its hash is stored, and inviting again makes a new one.
    link: str
    email_sent: bool
    # Why the email didn't go, in words safe to show; None when it went or email isn't set up.
    email_error: str | None


class InvitationAccept(BaseModel):
    token: Annotated[
        str, StringConstraints(min_length=20, max_length=128, pattern=r"^[A-Za-z0-9_-]+$")
    ]


class InvitationAccepted(BaseModel):
    org_id: uuid.UUID
    org_name: str
    role: Role


class MemberRoleUpdate(BaseModel):
    role: Role


class TeamCreate(BaseModel):
    name: Name


class TeamOut(BaseModel):
    id: uuid.UUID
    org_id: uuid.UUID
    name: str
    member_count: int = Field(ge=0)
    member_ids: list[uuid.UUID] = Field(
        default_factory=list, description="The first few people on the team, longest-standing first"
    )
    created_at: datetime


class TeamMemberOut(BaseModel):
    user_id: uuid.UUID
    email: str
    display_name: str | None


class TeamMemberAdd(BaseModel):
    user_id: uuid.UUID


# ---------- GitHub ----------


class GithubInstallationOut(BaseModel):
    id: uuid.UUID
    org_id: uuid.UUID
    installation_id: int
    account_login: str
    account_type: str
    repository_selection: str
    suspended: bool
    sync_status: str
    sync_error: str | None
    last_synced_at: datetime | None
    created_at: datetime


class GithubStatusOut(BaseModel):
    configured: bool
    missing: list[str]  # names of unset settings; only shown to admins
    installations: list[GithubInstallationOut]


class InstallUrlOut(BaseModel):
    url: str


class ClaimRequest(BaseModel):
    code: str = Field(min_length=1, max_length=200)
    installation_id: int = Field(gt=0)
    state: str | None = Field(default=None, max_length=100)


class IndexOut(BaseModel):
    """Code-index state of one repository. status is none until it is first indexed.

    Two things are built: the dependency map (no AI), then the AI search index. "mapped" means only
    the map was built, and `error` says why. After "failed" the map can still be there."""

    status: str  # none | queued | running | ready | mapped | failed | cancelled
    files: int
    chunks: int
    skipped_files: int
    skipped_chunks: int  # dropped because they looked like credentials
    indexed_at: datetime | None
    queued_at: datetime | None
    error: str | None
    mapped_files: int
    mapped_at: datetime | None  # when the dependency map was last built; None if never
    map_commit_sha: str | None
    searchable: bool  # a complete AI search index exists, perhaps of an older commit


class TreeEntryOut(BaseModel):
    path: str
    type: Literal["file", "dir", "submodule"]
    size: int | None
    secret: bool  # a file that usually holds credentials: listed, never shown


class RepoTreeOut(BaseModel):
    """A repository's files at one ref, read live from GitHub. Never stored."""

    ref: str
    default_branch: str | None
    entries: list[TreeEntryOut]
    truncated: bool  # the repository has more entries than are listed


class RepoFileOut(BaseModel):
    """One file's text, read live from GitHub, with credential-looking lines withheld."""

    path: str
    ref: str
    size: int
    language: str | None
    content: str | None  # None when the file isn't shown; `not_shown` says why
    not_shown: Literal["secret_file", "binary", "too_large"] | None
    withheld_lines: int
    truncated: bool  # only the first lines are shown
    lines: int
    html_url: str  # the same file on GitHub


class RepoOut(BaseModel):
    id: uuid.UUID
    full_name: str
    owner: str
    description: str | None
    private: bool
    archived: bool
    language: str | None
    default_branch: str | None
    html_url: str
    pushed_at: datetime | None
    open_pull_requests: int
    open_issues: int
    last_commit_at: datetime | None
    ci: str  # passing | failing | running | other | none
    index: IndexOut
    auto_review: bool  # new and updated pull requests are reviewed without anyone asking
    brief_comments: bool  # members may post the merge brief to GitHub


class CommitOut(BaseModel):
    sha: str
    message: str
    author: str | None
    repository: str
    committed_at: datetime | None
    url: str | None


class CiSummary(BaseModel):
    passing: int
    failing: int
    running: int
    other: int
    none: int


class OverviewOut(BaseModel):
    repositories: int
    open_pull_requests: int
    open_issues: int
    ci: CiSummary
    recent_commits: list[CommitOut]


# ---------- AI ----------


class AiUsageOut(BaseModel):
    days: int
    requests: int
    errors: int
    input_tokens: int
    output_tokens: int


class AiStatusOut(BaseModel):
    configured: bool
    provider: str | None
    model: str | None
    fallbacks: list[str]  # providers tried when the first can't answer, in order
    own_keys: bool  # the workspace runs on keys of its own, not the server's
    own_keys_available: bool  # this server can store keys (SECRETS_ENCRYPTION_KEY is set)
    embeddings_configured: bool
    missing: list[str]  # names of unset settings; only shown to admins
    usage: AiUsageOut


class AiProviderOut(BaseModel):
    provider: str
    default_model: str | None  # the server's *_MODEL name
    embeddings: bool  # a key for it also turns on code search


class AiKeyOut(BaseModel):
    """What is known about a saved key. Never the key, nor any part of it."""

    provider: str
    model: str
    updated_at: datetime


class AiKeysOut(BaseModel):
    available: bool
    providers: list[AiProviderOut]
    keys: list[AiKeyOut]  # the one used first at the front


class AiKeySavedOut(BaseModel):
    provider: str
    model: str
    note: str | None  # when the key was saved without the model having answered


def _api_key(value: SecretStr) -> SecretStr:
    key = value.get_secret_value().strip()
    if not re.fullmatch(r"[\x21-\x7e]{8,500}", key):
        raise ValueError("This doesn't look like an API key")
    return SecretStr(key)


def _model_name(value: str) -> str:
    # It becomes part of the provider's URL, so nothing that could change the path.
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:/@-]{0,99}", value) or ".." in value:
        raise ValueError("This doesn't look like a model name")
    return value


class AiKeyIn(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")

    api_key: Annotated[SecretStr, AfterValidator(_api_key)] | None = None
    model: Annotated[str, AfterValidator(_model_name)] | None = None


class AiUsageDayOut(BaseModel):
    day: Date  # UTC
    operations: int
    provider_calls: int  # what the provider counts: retries included
    errors: int
    input_tokens: int
    output_tokens: int


class AiUsageFeatureOut(BaseModel):
    feature: str
    operations: int
    provider_calls: int
    errors: int
    input_tokens: int
    output_tokens: int


class AiUsageModelOut(BaseModel):
    model: str
    operations: int
    provider_calls: int
    errors: int
    calls_last_24h: int  # daily quotas are usually per model


class AiUsageErrorOut(BaseModel):
    code: str  # e.g. quota_exhausted, rate_limited, unavailable
    count: int


class AiUsageDetailOut(BaseModel):
    days: int
    since: Date  # first day shown (UTC)
    operations: int
    provider_calls: int
    errors: int
    input_tokens: int
    output_tokens: int
    avg_latency_ms: int | None  # successful operations only
    calls_last_24h: int  # across all models
    daily_limit: int | None  # AI_DAILY_REQUEST_LIMIT, when set
    quota_hit_at: datetime | None  # last time the provider said a daily quota was used up
    by_day: list[AiUsageDayOut]
    by_feature: list[AiUsageFeatureOut]
    by_model: list[AiUsageModelOut]
    errors_by_code: list[AiUsageErrorOut]


class AiTestOut(BaseModel):
    ok: bool
    provider: str
    model: str
    latency_ms: int
    input_tokens: int
    output_tokens: int
    reply: str


# ---------- code search ----------


class SearchRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    query: Annotated[str, TypedText] = Field(min_length=1, max_length=500)
    repository_id: uuid.UUID | None = None
    limit: int = Field(default=8, ge=1, le=20)


class SearchHit(BaseModel):
    repository_id: uuid.UUID
    repository: str
    path: str
    start_line: int
    end_line: int
    symbol: str | None
    language: str | None
    score: float  # cosine similarity, higher is closer
    content: str
    also_in: list[str] = []  # other files holding exactly this code (copies, forks)
    commit_sha: str | None = None  # the commit these lines were indexed at; None if unknown


class SearchOut(BaseModel):
    results: list[SearchHit]


# ---------- dependency graph ----------


class GraphHotspot(BaseModel):
    path: str
    imported_by: int  # how many other files import it


class GraphExternal(BaseModel):
    name: str
    files: int  # how many files use it


class GraphCycle(BaseModel):
    files: list[str]
    size: int
    truncated: bool  # `files` shows only the first few of a large cycle


class GraphSummaryOut(BaseModel):
    index_status: str  # none, queued, running, ready, failed or cancelled
    commit_sha: str | None  # the snapshot this graph describes
    indexed_files: int
    analyzed_files: int  # indexed files in a language whose imports are read
    languages: list[str]  # the languages whose imports are read
    internal_links: int  # file-to-file imports found
    unresolved_links: int  # look like a path inside the repository, but no indexed file matches
    hotspots: list[GraphHotspot]
    external: list[GraphExternal]
    cycle_count: int
    cycles: list[GraphCycle]


class GraphImportOut(BaseModel):
    spec: str  # as written in the file
    line: int
    kind: Literal["internal", "external", "unresolved"]
    path: str | None  # the file it points at (internal only)


class GraphImporterOut(BaseModel):
    path: str
    line: int


class GraphImpactFile(BaseModel):
    path: str
    depth: int  # 1 = imports the file itself, 2 = imports a file that does, and so on


class GraphImpactOut(BaseModel):
    direct: int
    total: int
    files: list[GraphImpactFile]
    truncated: bool


class GraphFileOut(BaseModel):
    path: str
    language: str | None
    analyzed: bool  # False: its language is not read, so empty lists mean "unknown", not "none"
    commit_sha: str | None
    imports: list[GraphImportOut]
    imported_by: list[GraphImporterOut]
    impact: GraphImpactOut


# ---------- questions about code ----------


class AskRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    question: Annotated[str, TypedText] = Field(min_length=3, max_length=1000)
    repository_id: uuid.UUID | None = None


class AskCitation(BaseModel):
    n: int  # the [n] used in the answer text
    repository_id: uuid.UUID
    repository: str
    path: str
    start_line: int
    end_line: int
    symbol: str | None
    score: float
    # code: found by search; documentation: README or docs; import: one import statement, a real
    # file and line that shows what imports what and nothing about what the code does
    kind: Literal["code", "documentation", "import"] = "code"
    # The commit the cited lines were indexed at, for a link that shows exactly those lines. None
    # when unknown (indexed before this was recorded, or saved in an older conversation).
    commit_sha: str | None = None


class AskOut(BaseModel):
    answer: str  # Markdown with [n] citations
    confidence: str  # high | medium | low
    missing_context: str
    citations: list[AskCitation]
    sources_considered: int
    model: str
    input_tokens: int
    output_tokens: int


class IssuePlanStep(BaseModel):
    title: str
    detail: str  # Markdown with [n] citations


class IssuePlanOut(BaseModel):
    """A read-only plan for one issue. Nothing is stored or sent to GitHub."""

    issue_id: uuid.UUID
    repository: str
    number: int
    title: str
    html_url: str
    summary: str  # Markdown with [n] citations, like every text field below
    steps: list[IssuePlanStep]
    risks: list[str]
    open_questions: list[str]
    confidence: str  # high | medium | low
    citations: list[AskCitation]
    sources_considered: int
    withheld_lines: int  # issue lines not sent to the model because they looked like credentials
    model: str
    input_tokens: int
    output_tokens: int


# ---------- test drafts ----------


class DraftTestsRequest(BaseModel):
    path: Annotated[str, Field(min_length=1, max_length=1000, pattern=SINGLE_LINE)]


class DraftTarget(BaseModel):
    name: str
    found: bool  # the name appears in the file under test


class DraftCase(BaseModel):
    name: str
    checks: str  # Markdown with [n] citations


class DraftTestsOut(BaseModel):
    """Proposed tests for one file, for a person to read. Never run and never stored."""

    repository_id: uuid.UUID
    repository: str
    path: str  # the file under test
    ref: str  # the branch it was read from
    framework: str
    test_path: str | None  # where the tests would go; None when the suggestion was unusable
    test_path_note: str | None
    test_path_exists: bool
    code: str
    code_truncated: bool
    withheld_code_lines: int  # lines of the draft hidden because they looked like credentials
    source_withheld_lines: int  # lines of the file not sent to the model, for the same reason
    source_truncated: bool  # only the start of a long file was sent
    syntax: Literal["ok", "error", "not_checked"]
    syntax_error: str | None
    targets: list[DraftTarget]
    cases: list[DraftCase]
    assumptions: list[str]
    warnings: list[str]  # things in the code to look at twice before running it
    confidence: str  # high | medium | low
    citations: list[AskCitation]
    sources_considered: int
    model: str
    input_tokens: int
    output_tokens: int


# ---------- documentation drafts ----------


class DraftDocsRequest(BaseModel):
    path: Annotated[str, Field(min_length=1, max_length=1000, pattern=SINGLE_LINE)]


class DocEntryOut(BaseModel):
    name: str
    kind: Literal["module", "class", "function", "method", "constant", "type", "other"]
    line: int | None  # where the server found it in the file; None when it isn't there
    summary: str  # Markdown with [n] citations
    comment: str  # the doc comment to paste
    comment_ok: bool  # only a comment in the file's language, so pasting it adds no code
    comment_note: str | None


class DraftDocsOut(BaseModel):
    """Proposed documentation for one file, for a person to read. Never stored."""

    repository_id: uuid.UUID
    repository: str
    path: str
    ref: str  # the branch it was read from
    language: str | None
    overview: str  # Markdown with [n] citations
    entries: list[DocEntryOut]
    withheld_comment_lines: int  # lines of the draft hidden because they looked like credentials
    source_withheld_lines: int  # lines of the file not sent to the model, for the same reason
    source_truncated: bool  # only the start of a long file was sent
    confidence: str  # high | medium | low
    citations: list[AskCitation]
    sources_considered: int
    model: str
    input_tokens: int
    output_tokens: int


# ---------- pull request reviews ----------


class DiffLineOut(BaseModel):
    kind: Literal["add", "del", "ctx"]
    old_no: int | None  # None for added lines
    new_no: int | None  # None for removed lines
    text: str


class DiffHunkOut(BaseModel):
    header: str  # like "@@ -10,4 +10,6 @@"
    lines: list[DiffLineOut]


class ChangedFileOut(BaseModel):
    path: str
    status: str  # added | modified | removed | renamed | copied | changed | unchanged
    previous_path: str | None
    additions: int
    deletions: int
    patch_available: bool  # False for binary or very large files: GitHub sends no diff
    truncated: bool  # only the first lines are shown
    omitted: bool  # not shown: the pull request is too large to show in full
    hunks: list[DiffHunkOut]


class PullRequestFilesOut(BaseModel):
    """The pull request's changes as GitHub has them now. Read live, never stored."""

    files: list[ChangedFileOut]
    complete: bool  # False when the pull request has more files than are listed
    withheld_lines: int  # lines hidden because they looked like credentials
    files_url: str  # the same changes on GitHub


class FindingOut(BaseModel):
    id: uuid.UUID
    file: str
    start_line: int  # 0 = the whole file
    end_line: int
    category: str
    severity: str  # critical | high | medium | low | info
    confidence: str  # high | medium | low
    title: str
    explanation: str
    suggestion: str
    origin: str  # ai = the model, scan = the credential scanner
    status: str  # open | dismissed


class FindingUpdate(BaseModel):
    status: Literal["open", "dismissed"]


class ReviewStart(BaseModel):
    force: bool = False  # review again even if the pull request has not changed


class ReviewBriefOut(BaseModel):
    id: uuid.UUID
    status: str  # queued | running | ready | failed | cancelled
    risk: str | None
    open_findings: int
    serious_findings: int  # open critical or high
    finished_at: datetime | None
    stale: bool  # the pull request changed after this review
    error: str | None
    automatic: bool  # started by a GitHub event, not a person


class PullRequestOut(BaseModel):
    id: uuid.UUID
    repository_id: uuid.UUID
    repository: str
    number: int
    title: str
    state: str
    draft: bool
    merged: bool
    author: str | None
    html_url: str
    updated_at: datetime | None
    review: ReviewBriefOut | None


class ReviewOut(BaseModel):
    id: uuid.UUID
    pull_request_id: uuid.UUID
    status: str
    risk: str | None
    summary: str | None
    notes: str | None  # what was and wasn't reviewed
    head_sha: str | None
    model: str | None
    files_total: int
    files_reviewed: int
    input_tokens: int
    output_tokens: int
    queued_at: datetime | None
    finished_at: datetime | None
    error: str | None
    stale: bool
    automatic: bool  # started by a GitHub event, not a person
    findings: list[FindingOut]


class FileImpactOut(BaseModel):
    path: str
    status: str  # GitHub's: added, modified, removed, renamed, ...
    # The counts mean something only for "known"; otherwise they are unknown, not 0.
    state: Literal["known", "not_indexed", "unread_language"]
    is_test: bool
    direct: int
    total: int
    tests: int  # how many of the affected files are tests
    files: list[GraphImpactFile]
    truncated: bool  # `files` is cut; the counts are complete


class PullRequestImpactOut(BaseModel):
    index_status: str  # none, queued, running, ready, failed or cancelled
    commit_sha: str | None  # the snapshot of the default branch this was worked out from
    complete: bool  # False when the pull request has more files than were read
    affected: int  # different files that could be affected, not counting the changed ones
    untested: int  # changed source files that no indexed test reaches
    changed_tests: int  # test files in the pull request itself
    files: list[FileImpactOut]


class BriefFileOut(BaseModel):
    path: str
    status: str
    look_first: bool
    findings: int  # open findings of the latest review
    serious: int  # of those, critical or high
    worst: str | None
    # From the import graph; the two counts mean something only for "known".
    state: Literal["known", "not_indexed", "unread_language"]
    is_test: bool
    total: int
    tests: int


class MergeBriefOut(BaseModel):
    """Which files to look at first, by fixed rules (docs/REVIEWS.md). Never a verdict."""

    review_status: str  # none, queued, running, ready, failed or cancelled
    review_stale: bool  # the pull request changed after the review
    review_read_nothing: bool  # the review finished, but there was no file it could read
    reviewed_commit: str | None
    index_status: str
    indexed_commit: str | None
    complete: bool  # False when the pull request has more files than were read
    findings: int  # open findings of a finished review
    unplaced_findings: int  # of those, about files the pull request no longer changes
    files: list[BriefFileOut]  # in the order to read them
    can_comment: bool  # an admin allowed posting it, and the pull request is open
    comment_url: str | None  # our comment on GitHub, if one was posted
    commented_at: datetime | None


class BriefCommentPreview(BaseModel):
    """Exactly what would be posted on GitHub. Asking for it posts nothing."""

    body: str  # Markdown
    digest: str  # sent back to confirm this text and no other
    public: bool  # anyone on the internet could read the comment
    url: str | None  # the comment this would replace


class BriefCommentPost(BaseModel):
    digest: str = Field(pattern=r"^[0-9a-f]{64}$")


class BriefCommentOut(BaseModel):
    url: str
    updated: bool  # False when a new comment was added
    posted_at: datetime


class BriefCommentsSet(BaseModel):
    enabled: bool


class BriefCommentsOut(BaseModel):
    repository_id: uuid.UUID
    enabled: bool


class AutoReviewSet(BaseModel):
    enabled: bool


class AutoReviewOut(BaseModel):
    repository_id: uuid.UUID
    enabled: bool


# ---------- CI failure analysis ----------


class CiAnalysisStart(BaseModel):
    force: bool = False  # analyze again even if the run has not changed


class CiAnalysisBriefOut(BaseModel):
    id: uuid.UUID
    status: str  # queued | running | ready | failed | cancelled
    category: str | None
    confidence: str | None
    finished_at: datetime | None
    stale: bool  # the run changed (was re-run) after this analysis
    error: str | None


class CiRunOut(BaseModel):
    id: uuid.UUID
    repository_id: uuid.UUID
    repository: str
    name: str | None
    event: str | None
    branch: str | None
    run_number: int | None
    status: str | None
    conclusion: str | None
    html_url: str | None
    updated_at: datetime | None
    analyzable: bool  # a finished run that failed
    analysis: CiAnalysisBriefOut | None


class CiFailedStepOut(BaseModel):
    job: str
    step: str | None


class CiEvidenceOut(BaseModel):
    job: str
    quote: str  # copied from the log and checked against it


class CiAnalysisOut(BaseModel):
    id: uuid.UUID
    run_id: uuid.UUID  # our workflow run record
    status: str  # queued | running | ready | failed | cancelled
    summary: str | None
    category: str | None
    confidence: str | None
    likely_cause: str | None
    suggested_fix: str | None
    failed_steps: list[CiFailedStepOut]
    evidence: list[CiEvidenceOut]
    notes: str | None  # what was and wasn't read
    head_sha: str | None
    model: str | None
    jobs_total: int
    jobs_analyzed: int
    input_tokens: int
    output_tokens: int
    queued_at: datetime | None
    finished_at: datetime | None
    error: str | None
    stale: bool


# ---------- dashboard ----------


class DashboardStatsOut(BaseModel):
    repositories: int
    open_pull_requests: int
    open_issues: int
    reviews_completed: int  # finished AI reviews in the period
    ci_analyses_completed: int  # finished CI analyses in the period
    failed_runs: int  # workflow runs that failed or timed out in the period


class DashboardDayOut(BaseModel):
    day: Date  # UTC
    commits: int
    pull_requests_opened: int


class DashboardPullRequestOut(BaseModel):
    id: uuid.UUID
    repository: str
    number: int
    title: str
    author: str | None
    draft: bool
    html_url: str
    updated_at: datetime | None


class DashboardIssueOut(BaseModel):
    id: uuid.UUID
    repository: str
    number: int
    title: str
    author: str | None
    comments: int
    html_url: str
    updated_at: datetime | None


class DashboardReviewOut(BaseModel):
    id: uuid.UUID
    pull_request_id: uuid.UUID
    repository: str
    number: int
    title: str
    status: str  # queued | running | ready | failed | cancelled
    read_nothing: bool  # ready, but there was no file it could read
    open_findings: int
    serious_findings: int  # critical or high
    finished_at: datetime | None


class DashboardRunOut(BaseModel):
    id: uuid.UUID
    repository: str
    name: str | None
    branch: str | None
    conclusion: str | None
    html_url: str | None
    updated_at: datetime | None
    analysis_status: str | None  # latest AI analysis of this run, if any


class DashboardOut(BaseModel):
    days: int
    since: Date
    github_connected: bool  # at least one GitHub installation is connected
    last_synced_at: datetime | None
    stats: DashboardStatsOut
    activity: list[DashboardDayOut]
    recent_pull_requests: list[DashboardPullRequestOut]
    recent_reviews: list[DashboardReviewOut]
    recent_failed_runs: list[DashboardRunOut]
    open_issues: list[DashboardIssueOut]


# ---------- issues ----------


class IssueOut(BaseModel):
    id: uuid.UUID
    repository_id: uuid.UUID
    repository: str
    number: int
    title: str
    state: str  # open | closed
    author: str | None
    comments: int
    html_url: str
    created_at: datetime | None
    updated_at: datetime | None


# ---------- analytics ----------


class AnalyticsDayOut(BaseModel):
    day: Date  # UTC
    reviews_finished: int
    ci_analyses_finished: int
    runs_succeeded: int
    runs_failed: int  # failure or timed out


class AnalyticsSeverityOut(BaseModel):
    severity: str  # critical | high | medium | low | info
    count: int


class AnalyticsOut(BaseModel):
    days: int
    since: Date
    reviews_finished: int
    ci_analyses_finished: int
    runs_succeeded: int
    runs_failed: int
    ci_success_rate: float | None  # succeeded / (succeeded + failed); None when there were none
    avg_review_seconds: int | None  # from start to finish, finished reviews only
    avg_ci_analysis_seconds: int | None
    findings_by_severity: list[AnalyticsSeverityOut]  # every severity, even when zero
    by_day: list[AnalyticsDayOut]


# ---------- assistant conversations ----------


class ConversationCreate(BaseModel):
    repository_id: uuid.UUID | None = None  # null: ask across all indexed repositories


class ConversationOut(BaseModel):
    id: uuid.UUID
    title: str
    repository_id: uuid.UUID | None
    repository: str | None
    message_count: int
    created_at: datetime
    updated_at: datetime


class ConversationMessageOut(BaseModel):
    id: uuid.UUID
    role: str  # user | assistant
    content: str  # assistant answers are Markdown with [n] citations
    citations: list[AskCitation]
    confidence: str | None
    missing_context: str | None
    sources_considered: int | None
    model: str | None
    input_tokens: int
    output_tokens: int
    created_at: datetime


class ConversationDetailOut(ConversationOut):
    messages: list[ConversationMessageOut]
    # How many earlier questions and answers a new question takes along as context (0: none)
    follow_up_turns: int = 0


class MessageCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    question: Annotated[str, TypedText] = Field(min_length=3, max_length=1000)


class MessagePairOut(BaseModel):
    user: ConversationMessageOut
    assistant: ConversationMessageOut


# ---------- billing (docs/BILLING.md) ----------


class PlanLimitsOut(BaseModel):
    members: int
    repos: int
    daily_tokens: int
    daily_requests: int


class PlanOut(BaseModel):
    name: Literal["free", "starter", "team"]
    price_label: str  # shown on the page; Paddle's checkout shows the exact price with tax
    limits: PlanLimitsOut
    available: bool  # its Paddle prices are configured, so it can be bought


class BillingUsageOut(BaseModel):
    members: int
    repos: int
    tokens_today: int
    requests_today: int


class CheckoutConfigOut(BaseModel):
    """What the browser needs to open Paddle's checkout. The client-side token is public by
    design; the API key never leaves the server."""

    environment: Literal["sandbox", "production"]
    client_token: str


class BillingOut(BaseModel):
    enabled: bool  # BILLING_PROVIDER=paddle; when false nothing is limited by plan
    plan: Literal["free", "starter", "team"]
    status: str | None  # the subscription's status at Paddle, None on Free
    interval: Literal["month", "year"] | None
    renews_at: datetime | None
    cancel_at: datetime | None
    limits: PlanLimitsOut | None
    usage: BillingUsageOut
    plans: list[PlanOut]
    checkout: CheckoutConfigOut | None
    can_manage: bool  # admins and owners can upgrade, change plan and open the portal


class CheckoutIn(BaseModel):
    plan: Literal["starter", "team"]
    interval: Literal["month", "year"] = "month"


class CheckoutOut(BaseModel):
    transaction_id: str


class PortalOut(BaseModel):
    url: str
