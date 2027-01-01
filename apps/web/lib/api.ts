import { config } from "@/lib/config";

export type ServiceStatus = "ok" | "down";

export interface HealthResponse {
  status: "ok" | "degraded";
  product: string;
  environment: string;
  database: ServiceStatus;
  redis: ServiceStatus;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

/**
 * Nothing came back: the server is starting, down, or the connection was lost. Not an ApiError, because the API
 * said nothing. A change may still have been made, so the text asks for a reload before trying again.
 */
export class NoAnswerError extends Error {
  constructor(cause: unknown) {
    super("No answer from the server. It may be starting up: wait a minute, reload the page, then try again.", { cause });
  }
}

/** `fetch` from our API, with words people understand in place of the browser's "Failed to fetch". */
async function send(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(`${config.apiUrl}/api/v1${path}`, init);
  } catch (error) {
    throw new NoAnswerError(error);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await send(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
    cache: "no-store",
  });
  // /health returns a valid JSON body on 503 too, so only fail on unparseable responses
  const body = await res.json().catch(() => null);
  if (body === null) throw new ApiError(`Request failed: ${res.status}`, res.status);
  return body as T;
}

export const api = {
  health: () => request<HealthResponse>("/health"),
};

// ---------- authenticated endpoints ----------

export type Role = "viewer" | "member" | "admin" | "owner";

export interface OrgWithRole {
  id: string;
  name: string;
  slug: string;
  created_at: string;
  role: Role;
}

export interface Me {
  user: { id: string; email: string; display_name: string | null };
  organizations: OrgWithRole[];
}

/** The API's `detail`: a sentence, or (for a field it can't accept) a list whose first entry says why. */
function errorDetail(body: { detail?: unknown } | null): string | null {
  const detail = body?.detail;
  if (typeof detail === "string") return detail;
  const first: unknown = Array.isArray(detail) ? detail[0]?.msg : null;
  return typeof first === "string" ? first.replace(/^Value error, /, "") : null;
}

async function authed<T>(path: string, token: string, init?: RequestInit): Promise<T> {
  const res = await send(path, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...init?.headers,
    },
    cache: "no-store",
  });
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw new ApiError(errorDetail(body) ?? `Request failed (${res.status})`, res.status);
  }
  return body as T;
}

const PAGE = 100; // the most the API gives at once

/**
 * A whole list, page by page, for the pages that search, filter or choose from all of it. A list can move
 * between two requests (a push reorders repositories), so a row that comes twice is kept once. It also stops
 * when a page brings nothing new: an API older than this web app ignores the page and sends everything.
 */
async function everyPage<T>(path: string, token: string, idOf: (row: T) => string): Promise<T[]> {
  const rows = new Map<string, T>();
  for (let offset = 0; ; offset += PAGE) {
    const page = await authed<T[]>(`${path}?limit=${PAGE}&offset=${offset}`, token);
    const before = rows.size;
    for (const row of page) if (!rows.has(idOf(row))) rows.set(idOf(row), row);
    if (page.length < PAGE || rows.size === before) return [...rows.values()];
  }
}

export const authedApi = {
  me: (token: string) => authed<Me>("/me", token),
  createOrg: (token: string, name: string) =>
    authed<OrgWithRole>("/orgs", token, { method: "POST", body: JSON.stringify({ name }) }),
};

// ---------- organizations, GitHub, repositories ----------

export interface GithubInstallation {
  id: string;
  org_id: string;
  installation_id: number;
  account_login: string;
  account_type: string;
  repository_selection: string;
  suspended: boolean;
  sync_status: "idle" | "running" | "failed";
  sync_error: string | null;
  last_synced_at: string | null;
  created_at: string;
}

export interface GithubStatus {
  configured: boolean;
  missing: string[];
  installations: GithubInstallation[];
}

export type CiState = "passing" | "failing" | "running" | "other" | "none";

/** How far a background job (index, review, CI analysis) has got. */
export type JobStatus = "queued" | "running" | "ready" | "failed" | "cancelled";

export type IndexStatus = "none" | "mapped" | JobStatus; // mapped: only the dependency map was built

export interface RepoIndex {
  status: IndexStatus;
  files: number;
  chunks: number;
  skipped_files: number;
  skipped_chunks: number; // dropped because they looked like credentials
  indexed_at: string | null;
  queued_at: string | null;
  error: string | null;
  mapped_files: number; // files in the dependency map, which is built without AI
  mapped_at: string | null;
  map_commit_sha: string | null;
  searchable: boolean; // a complete AI search index exists, perhaps of an older commit
}

export interface Repo {
  id: string;
  full_name: string;
  owner: string;
  description: string | null;
  private: boolean;
  archived: boolean;
  language: string | null;
  default_branch: string | null;
  html_url: string;
  pushed_at: string | null;
  open_pull_requests: number;
  open_issues: number;
  last_commit_at: string | null;
  ci: CiState;
  index: RepoIndex;
  auto_review: boolean; // new and updated pull requests are reviewed without anyone asking
  brief_comments: boolean; // members may post the merge brief to GitHub
}

export interface Overview {
  repositories: number;
  open_pull_requests: number;
  open_issues: number;
  ci: { passing: number; failing: number; running: number; other: number; none: number };
  recent_commits: {
    sha: string;
    message: string;
    author: string | null;
    repository: string;
    committed_at: string | null;
    url: string | null;
  }[];
}

export const orgApi = {
  org: (token: string, orgId: string) => authed<OrgWithRole>(`/orgs/${orgId}`, token),
  overview: (token: string, orgId: string) => authed<Overview>(`/orgs/${orgId}/overview`, token),
  repos: (token: string, orgId: string) => everyPage<Repo>(`/orgs/${orgId}/repos`, token, (r) => r.id),
  githubStatus: (token: string, orgId: string) =>
    authed<GithubStatus>(`/orgs/${orgId}/github`, token),
  installUrl: (token: string, orgId: string) =>
    authed<{ url: string }>(`/orgs/${orgId}/github/install-url`, token, { method: "POST" }),
  sync: (token: string, orgId: string, installationId: string) =>
    authed<GithubInstallation>(`/orgs/${orgId}/github/installations/${installationId}/sync`, token, {
      method: "POST",
    }),
  disconnect: (token: string, orgId: string, installationId: string) =>
    authed<void>(`/orgs/${orgId}/github/installations/${installationId}`, token, {
      method: "DELETE",
    }),
  claim: (token: string, body: { code: string; installation_id: number; state: string | null }) =>
    authed<GithubInstallation>("/github/installations/claim", token, {
      method: "POST",
      body: JSON.stringify(body),
    }),
};

// ---------- AI ----------

export interface AiStatus {
  configured: boolean;
  provider: string | null;
  model: string | null;
  fallbacks: string[]; // providers tried when the first can't answer, in order
  own_keys: boolean; // this workspace runs on keys of its own, not the server's
  own_keys_available: boolean; // the server can store keys
  embeddings_configured: boolean;
  missing: string[]; // names of unset server settings; only filled in for admins
  usage: {
    days: number;
    requests: number;
    errors: number;
    input_tokens: number;
    output_tokens: number;
  };
}

/** What is known about a workspace's AI keys. The API never sends any part of a key. */
export interface AiKeys {
  available: boolean;
  providers: { provider: string; default_model: string | null; embeddings: boolean }[];
  keys: { provider: string; model: string; updated_at: string }[]; // the one used first at the front
}

export interface AiTestResult {
  ok: boolean;
  provider: string;
  model: string;
  latency_ms: number;
  input_tokens: number;
  output_tokens: number;
  reply: string;
}

export interface AiUsageRow {
  operations: number;
  provider_calls: number; // what the provider counts: retries included
  errors: number;
  input_tokens: number;
  output_tokens: number;
}

export interface AiUsageDetail extends AiUsageRow {
  days: number;
  since: string;
  avg_latency_ms: number | null;
  calls_last_24h: number;
  daily_limit: number | null; // AI_DAILY_REQUEST_LIMIT, when the server has it set
  quota_hit_at: string | null; // last time the provider said a daily quota was used up
  by_day: (AiUsageRow & { day: string })[];
  by_feature: (AiUsageRow & { feature: string })[];
  by_model: {
    model: string;
    operations: number;
    provider_calls: number;
    errors: number;
    calls_last_24h: number;
  }[];
  errors_by_code: { code: string; count: number }[];
}

export const aiApi = {
  status: (token: string, orgId: string) => authed<AiStatus>(`/orgs/${orgId}/ai`, token),
  usage: (token: string, orgId: string, days: number) =>
    authed<AiUsageDetail>(`/orgs/${orgId}/ai/usage?days=${days}`, token),
  test: (token: string, orgId: string) =>
    authed<AiTestResult>(`/orgs/${orgId}/ai/test`, token, { method: "POST" }),
  keys: (token: string, orgId: string) => authed<AiKeys>(`/orgs/${orgId}/ai/keys`, token),
  /** Tries the key with the provider first. Without `api_key` only the model of a saved key changes. */
  saveKey: (token: string, orgId: string, provider: string, body: { api_key?: string; model: string }) =>
    authed<{ provider: string; model: string; note: string | null }>(`/orgs/${orgId}/ai/keys/${provider}`, token, {
      method: "PUT",
      body: JSON.stringify(body),
    }),
  useKeyFirst: (token: string, orgId: string, provider: string) =>
    authed<void>(`/orgs/${orgId}/ai/keys/${provider}/main`, token, { method: "POST" }),
  removeKey: (token: string, orgId: string, provider: string) =>
    authed<void>(`/orgs/${orgId}/ai/keys/${provider}`, token, { method: "DELETE" }),
};

// ---------- code index and search ----------

export interface SearchHit {
  repository_id: string;
  repository: string;
  path: string;
  start_line: number;
  end_line: number;
  symbol: string | null;
  language: string | null;
  score: number;
  content: string;
  also_in: string[]; // other files holding exactly this code
  commit_sha?: string | null; // the commit these lines were indexed at, for an exact link
}

export interface AskCitation {
  n: number; // the [n] used in the answer text
  repository_id: string;
  repository: string;
  path: string;
  start_line: number;
  end_line: number;
  symbol: string | null;
  score: number;
  commit_sha?: string | null; // the commit the cited lines were indexed at; absent in older answers
}

export interface AskResult {
  answer: string; // Markdown with [n] citations
  confidence: "high" | "medium" | "low";
  missing_context: string;
  citations: AskCitation[];
  sources_considered: number;
  model: string;
  input_tokens: number;
  output_tokens: number;
}

export const codeApi = {
  startIndex: (token: string, orgId: string, repoId: string) =>
    authed<RepoIndex>(`/orgs/${orgId}/repos/${repoId}/index`, token, { method: "POST" }),
  cancelIndex: (token: string, orgId: string, repoId: string) =>
    authed<RepoIndex>(`/orgs/${orgId}/repos/${repoId}/index/cancel`, token, { method: "POST" }),
  ask: (token: string, orgId: string, body: { question: string; repository_id?: string }) =>
    authed<AskResult>(`/orgs/${orgId}/ask`, token, { method: "POST", body: JSON.stringify(body) }),
  search: (token: string, orgId: string, body: { query: string; repository_id?: string }) =>
    authed<{ results: SearchHit[] }>(`/orgs/${orgId}/search`, token, {
      method: "POST",
      body: JSON.stringify(body),
    }),
};

// ---------- pull request reviews ----------

export type Severity = "critical" | "high" | "medium" | "low" | "info";

export interface Finding {
  id: string;
  file: string;
  start_line: number; // 0 = the whole file
  end_line: number;
  category: string;
  severity: Severity;
  confidence: "high" | "medium" | "low";
  title: string;
  explanation: string;
  suggestion: string;
  origin: "ai" | "scan"; // scan = found by the credential scanner, not the model
  status: "open" | "dismissed";
}

export interface ReviewBrief {
  id: string;
  status: JobStatus;
  risk: "low" | "medium" | "high" | null; // null on a finished review: no file it could read
  open_findings: number;
  serious_findings: number; // open critical or high
  finished_at: string | null;
  stale: boolean; // the pull request changed after this review
  error: string | null;
  automatic: boolean; // started by a GitHub event, not a person
}

export interface PullRequestRow {
  id: string;
  repository_id: string;
  repository: string;
  number: number;
  title: string;
  state: string;
  draft: boolean;
  merged: boolean;
  author: string | null;
  html_url: string;
  updated_at: string | null;
  review: ReviewBrief | null;
}

export interface Review {
  id: string;
  pull_request_id: string;
  status: JobStatus;
  risk: "low" | "medium" | "high" | null;
  summary: string | null;
  notes: string | null; // what was and was not reviewed
  head_sha: string | null;
  model: string | null;
  files_total: number;
  files_reviewed: number;
  input_tokens: number;
  output_tokens: number;
  queued_at: string | null;
  finished_at: string | null;
  error: string | null;
  stale: boolean;
  automatic: boolean; // started by a GitHub event, not a person
  findings: Finding[];
}

/** Filters and paging shared by the list endpoints. */
export interface PageOptions {
  repoId?: string;
  q?: string;
  limit?: number;
  offset?: number;
}

function query(params: Record<string, string | number | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === "") continue;
    sp.set(k === "repoId" ? "repo_id" : k, String(v));
  }
  const text = sp.toString();
  return text ? `?${text}` : "";
}

/** One line of a diff. Removed lines have no new number, added lines no old one. */
export interface DiffLine {
  kind: "add" | "del" | "ctx";
  old_no: number | null;
  new_no: number | null;
  text: string;
}

export interface ChangedFile {
  path: string;
  status: string; // added | modified | removed | renamed | copied | changed | unchanged
  previous_path: string | null;
  additions: number;
  deletions: number;
  patch_available: boolean; // false for binary or very large files: GitHub sends no diff
  truncated: boolean; // only the first lines are shown
  omitted: boolean; // not shown: the pull request is too large to show in full
  hunks: { header: string; lines: DiffLine[] }[];
}

/** A pull request's changes as GitHub has them now. Read live, never stored. */
export interface PullRequestFiles {
  files: ChangedFile[];
  complete: boolean; // false when the pull request has more files than are listed
  withheld_lines: number; // hidden because they looked like credentials
  files_url: string;
}

export interface FileImpact {
  path: string;
  status: string;
  state: "known" | "not_indexed" | "unread_language"; // the counts mean something only for "known"
  is_test: boolean;
  direct: number;
  total: number;
  tests: number; // how many of the affected files are tests
  files: { path: string; depth: number }[];
  truncated: boolean; // `files` is cut; the counts are complete
}

export interface PullRequestImpact {
  index_status: string; // "none" when the repository was never indexed
  commit_sha: string | null; // the snapshot of the default branch this was worked out from
  complete: boolean; // false when the pull request has more files than were read
  affected: number; // not counting the changed files themselves
  untested: number; // changed source files that no indexed test reaches
  changed_tests: number;
  files: FileImpact[];
}

export interface BriefFile {
  path: string;
  status: string;
  look_first: boolean;
  findings: number; // open findings of the latest review
  serious: number; // of those, critical or high
  worst: Severity | null;
  state: FileImpact["state"]; // the two counts mean something only for "known"
  is_test: boolean;
  total: number;
  tests: number;
}

/** Which files to look at first, by fixed rules. Never a verdict on the pull request. */
export interface MergeBrief {
  review_status: "none" | "queued" | "running" | "ready" | "failed" | "cancelled";
  review_stale: boolean;
  review_read_nothing: boolean; // finished, but there was no file it could read
  reviewed_commit: string | null;
  index_status: string;
  indexed_commit: string | null;
  complete: boolean;
  findings: number;
  unplaced_findings: number; // about files the pull request no longer changes
  files: BriefFile[]; // in the order to read them
  can_comment: boolean; // an admin allowed posting it, and the pull request is open
  comment_url: string | null; // our comment on GitHub, if one was posted
  commented_at: string | null;
}

/** Exactly what would be posted on GitHub. Asking for it posts nothing. */
export interface BriefCommentPreview {
  body: string; // Markdown
  digest: string; // sent back to confirm this text and no other
  public: boolean;
  url: string | null; // the comment this would replace
}

export const reviewApi = {
  /** From the stored review and import statements: no AI request. */
  brief: (token: string, orgId: string, prId: string) =>
    authed<MergeBrief>(`/orgs/${orgId}/pull-requests/${prId}/brief`, token),
  briefComment: (token: string, orgId: string, prId: string) =>
    authed<BriefCommentPreview>(`/orgs/${orgId}/pull-requests/${prId}/brief/comment`, token),
  /** Writes to GitHub. Only after a person read the text that `digest` stands for. */
  postBrief: (token: string, orgId: string, prId: string, digest: string) =>
    authed<{ url: string; updated: boolean; posted_at: string }>(
      `/orgs/${orgId}/pull-requests/${prId}/brief/comment`,
      token,
      { method: "POST", body: JSON.stringify({ digest }) },
    ),
  /** From stored import statements: no AI request. */
  impact: (token: string, orgId: string, prId: string) =>
    authed<PullRequestImpact>(`/orgs/${orgId}/pull-requests/${prId}/impact`, token),
  files: (token: string, orgId: string, prId: string) =>
    authed<PullRequestFiles>(`/orgs/${orgId}/pull-requests/${prId}/files`, token),
  list: (token: string, orgId: string, state: "open" | "all", opts: PageOptions = {}) =>
    authed<PullRequestRow[]>(`/orgs/${orgId}/pull-requests${query({ state, ...opts })}`, token),
  pull: (token: string, orgId: string, prId: string) =>
    authed<PullRequestRow>(`/orgs/${orgId}/pull-requests/${prId}`, token),
  get: (token: string, orgId: string, prId: string) =>
    authed<Review | null>(`/orgs/${orgId}/pull-requests/${prId}/review`, token),
  start: (token: string, orgId: string, prId: string, force: boolean) =>
    authed<Review>(`/orgs/${orgId}/pull-requests/${prId}/review`, token, {
      method: "POST",
      body: JSON.stringify({ force }),
    }),
  cancel: (token: string, orgId: string, prId: string) =>
    authed<Review>(`/orgs/${orgId}/pull-requests/${prId}/review/cancel`, token, { method: "POST" }),
  setFinding: (token: string, orgId: string, findingId: string, status: "open" | "dismissed") =>
    authed<Finding>(`/orgs/${orgId}/review-findings/${findingId}`, token, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    }),
};

// ---------- CI failure analysis ----------

export type CiCategory =
  | "test_failure"
  | "build_error"
  | "lint_or_types"
  | "dependency"
  | "configuration"
  | "infrastructure"
  | "flaky_or_timeout"
  | "unknown";

export interface CiAnalysisBrief {
  id: string;
  status: JobStatus;
  category: CiCategory | null;
  confidence: "high" | "medium" | "low" | null;
  finished_at: string | null;
  stale: boolean; // the run changed (was re-run) after this analysis
  error: string | null;
}

export interface CiRunRow {
  id: string;
  repository_id: string;
  repository: string;
  name: string | null;
  event: string | null;
  branch: string | null;
  run_number: number | null;
  status: string | null;
  conclusion: string | null;
  html_url: string | null;
  updated_at: string | null;
  analyzable: boolean; // a finished run that failed
  analysis: CiAnalysisBrief | null;
}

export interface CiAnalysis {
  id: string;
  run_id: string;
  status: JobStatus;
  summary: string | null;
  category: CiCategory | null;
  confidence: "high" | "medium" | "low" | null;
  likely_cause: string | null;
  suggested_fix: string | null;
  failed_steps: { job: string; step: string | null }[];
  evidence: { job: string; quote: string }[]; // copied from the logs and checked against them
  notes: string | null; // what was and was not read
  head_sha: string | null;
  model: string | null;
  jobs_total: number;
  jobs_analyzed: number;
  input_tokens: number;
  output_tokens: number;
  queued_at: string | null;
  finished_at: string | null;
  error: string | null;
  stale: boolean;
}

export const ciApi = {
  cancel: (token: string, orgId: string, runId: string) =>
    authed<CiAnalysis>(`/orgs/${orgId}/ci-runs/${runId}/analysis/cancel`, token, { method: "POST" }),
  list: (token: string, orgId: string, state: "failed" | "all", opts: PageOptions = {}) =>
    authed<CiRunRow[]>(`/orgs/${orgId}/ci-runs${query({ state, ...opts })}`, token),
  run: (token: string, orgId: string, runId: string) =>
    authed<CiRunRow>(`/orgs/${orgId}/ci-runs/${runId}`, token),
  get: (token: string, orgId: string, runId: string) =>
    authed<CiAnalysis | null>(`/orgs/${orgId}/ci-runs/${runId}/analysis`, token),
  start: (token: string, orgId: string, runId: string, force: boolean) =>
    authed<CiAnalysis>(`/orgs/${orgId}/ci-runs/${runId}/analysis`, token, {
      method: "POST",
      body: JSON.stringify({ force }),
    }),
};


// ---------- dashboard ----------

export interface DashboardData {
  days: number;
  since: string;
  github_connected: boolean;
  last_synced_at: string | null;
  stats: {
    repositories: number;
    open_pull_requests: number;
    open_issues: number;
    reviews_completed: number; // finished AI reviews in the period
    ci_analyses_completed: number; // finished CI analyses in the period
    failed_runs: number; // workflow runs that failed or timed out in the period
  };
  activity: { day: string; commits: number; pull_requests_opened: number }[];
  recent_pull_requests: {
    id: string;
    repository: string;
    number: number;
    title: string;
    author: string | null;
    draft: boolean;
    html_url: string;
    updated_at: string | null;
  }[];
  recent_reviews: {
    id: string;
    pull_request_id: string;
    repository: string;
    number: number;
    title: string;
    status: JobStatus;
    read_nothing: boolean; // ready, but there was no file it could read
    open_findings: number;
    serious_findings: number;
    finished_at: string | null;
  }[];
  recent_failed_runs: {
    id: string;
    repository: string;
    name: string | null;
    branch: string | null;
    conclusion: string | null;
    html_url: string | null;
    updated_at: string | null;
    analysis_status: JobStatus | null;
  }[];
  open_issues: {
    id: string;
    repository: string;
    number: number;
    title: string;
    author: string | null;
    comments: number;
    html_url: string;
    updated_at: string | null;
  }[];
}

export const dashboardApi = {
  get: (token: string, orgId: string, days: number) =>
    authed<DashboardData>(`/orgs/${orgId}/dashboard?days=${days}`, token),
};


// ---------- repositories: commits and issues ----------

export interface CommitRow {
  sha: string;
  message: string;
  author: string | null;
  repository: string;
  committed_at: string | null;
  url: string | null;
}

export interface IssueRow {
  id: string;
  repository_id: string;
  repository: string;
  number: number;
  title: string;
  state: "open" | "closed";
  author: string | null;
  comments: number;
  html_url: string;
  created_at: string | null;
  updated_at: string | null;
}

export interface TreeEntry {
  path: string;
  type: "file" | "dir" | "submodule";
  size: number | null;
  secret: boolean; // a file that usually holds credentials: listed, never shown
}

/** A repository's files at one ref, read live from GitHub. Never stored. */
export interface RepoTree {
  ref: string;
  default_branch: string | null;
  entries: TreeEntry[];
  truncated: boolean;
}

/** One file's text, read live from GitHub, with credential-looking lines withheld. */
export interface RepoFile {
  path: string;
  ref: string;
  size: number;
  language: string | null;
  content: string | null; // null when not shown; not_shown says why
  not_shown: "secret_file" | "binary" | "too_large" | null;
  withheld_lines: number;
  truncated: boolean;
  lines: number;
  html_url: string;
}

export const repoApi = {
  commits: (token: string, orgId: string, repoId: string, opts: { limit?: number; offset?: number }) =>
    authed<CommitRow[]>(`/orgs/${orgId}/repos/${repoId}/commits${query(opts)}`, token),
  tree: (token: string, orgId: string, repoId: string) =>
    authed<RepoTree>(`/orgs/${orgId}/repos/${repoId}/tree`, token),
  file: (token: string, orgId: string, repoId: string, path: string) =>
    authed<RepoFile>(`/orgs/${orgId}/repos/${repoId}/file${query({ path })}`, token),
  /** Admins only. Reviews stay in DevPilot; nothing is posted to GitHub. */
  setAutoReview: (token: string, orgId: string, repoId: string, enabled: boolean) =>
    authed<{ repository_id: string; enabled: boolean }>(`/orgs/${orgId}/repos/${repoId}/auto-review`, token, {
      method: "PUT",
      body: JSON.stringify({ enabled }),
    }),
  /** Admins only. Lets members post the merge brief; posts nothing by itself. */
  setBriefComments: (token: string, orgId: string, repoId: string, enabled: boolean) =>
    authed<{ repository_id: string; enabled: boolean }>(`/orgs/${orgId}/repos/${repoId}/brief-comments`, token, {
      method: "PUT",
      body: JSON.stringify({ enabled }),
    }),
};

/** A read-only plan for one issue. Nothing is stored or sent to GitHub. */
export interface IssuePlan {
  issue_id: string;
  repository: string;
  number: number;
  title: string;
  html_url: string;
  summary: string; // Markdown with [n] citations, like every text below
  steps: { title: string; detail: string }[];
  risks: string[];
  open_questions: string[];
  confidence: "high" | "medium" | "low";
  citations: AskCitation[];
  sources_considered: number;
  withheld_lines: number; // issue lines not sent to the model because they looked like credentials
  model: string;
  input_tokens: number;
  output_tokens: number;
}

export const issueApi = {
  list: (
    token: string,
    orgId: string,
    state: "open" | "closed" | "all",
    opts: PageOptions = {},
  ) => authed<IssueRow[]>(`/orgs/${orgId}/issues${query({ state, ...opts })}`, token),
  plan: (token: string, orgId: string, issueId: string) =>
    authed<IssuePlan>(`/orgs/${orgId}/issues/${issueId}/plan`, token, { method: "POST" }),
};


// ---------- analytics ----------

export interface Analytics {
  days: number;
  since: string;
  reviews_finished: number;
  ci_analyses_finished: number;
  runs_succeeded: number;
  runs_failed: number;
  ci_success_rate: number | null; // null when there were no finished runs
  avg_review_seconds: number | null;
  avg_ci_analysis_seconds: number | null;
  findings_by_severity: { severity: "critical" | "high" | "medium" | "low" | "info"; count: number }[];
  by_day: {
    day: string;
    reviews_finished: number;
    ci_analyses_finished: number;
    runs_succeeded: number;
    runs_failed: number;
  }[];
}

export const analyticsApi = {
  get: (token: string, orgId: string, days: number) =>
    authed<Analytics>(`/orgs/${orgId}/analytics?days=${days}`, token),
};


// ---------- members, teams and workspace settings ----------

export interface Member {
  user_id: string;
  email: string;
  display_name: string | null;
  role: Role;
  joined_at: string;
}

export interface Invitation {
  id: string;
  email: string;
  role: Role;
  invited_by: string | null;
  created_at: string;
  expires_at: string;
  expired: boolean;
}

export interface InvitationCreated {
  invitation: Invitation;
  /** Shown once: only its hash is kept, and inviting again makes a new one. */
  link: string;
  email_sent: boolean;
  /** Why the email didn't go; null when it went or when email isn't set up on the server. */
  email_error: string | null;
}

export interface InvitationAccepted {
  org_id: string;
  org_name: string;
  role: Role;
}

export const invitationsApi = {
  list: (token: string, orgId: string) => everyPage<Invitation>(`/orgs/${orgId}/invitations`, token, (i) => i.id),
  create: (token: string, orgId: string, email: string, role: Role) =>
    authed<InvitationCreated>(`/orgs/${orgId}/invitations`, token, {
      method: "POST",
      body: JSON.stringify({ email, role }),
    }),
  withdraw: (token: string, orgId: string, invitationId: string) =>
    authed<void>(`/orgs/${orgId}/invitations/${invitationId}`, token, { method: "DELETE" }),
  accept: (token: string, secret: string) =>
    authed<InvitationAccepted>("/invitations/accept", token, {
      method: "POST",
      body: JSON.stringify({ token: secret }),
    }),
};

export interface Team {
  id: string;
  org_id: string;
  name: string;
  member_count: number;
  /** The first few people on it; `teamsApi.members` has them all. */
  member_ids: string[];
  created_at: string;
}

export interface TeamMember {
  user_id: string;
  email: string;
  display_name: string | null;
}

export const membersApi = {
  list: (token: string, orgId: string) => everyPage<Member>(`/orgs/${orgId}/members`, token, (m) => m.user_id),
  setRole: (token: string, orgId: string, userId: string, role: Role) =>
    authed<Member>(`/orgs/${orgId}/members/${userId}`, token, { method: "PATCH", body: JSON.stringify({ role }) }),
  remove: (token: string, orgId: string, userId: string) =>
    authed<void>(`/orgs/${orgId}/members/${userId}`, token, { method: "DELETE" }),
};

export const teamsApi = {
  list: (token: string, orgId: string) => everyPage<Team>(`/orgs/${orgId}/teams`, token, (t) => t.id),
  create: (token: string, orgId: string, name: string) =>
    authed<Team>(`/orgs/${orgId}/teams`, token, { method: "POST", body: JSON.stringify({ name }) }),
  remove: (token: string, orgId: string, teamId: string) =>
    authed<void>(`/orgs/${orgId}/teams/${teamId}`, token, { method: "DELETE" }),
  members: (token: string, orgId: string, teamId: string) =>
    everyPage<TeamMember>(`/orgs/${orgId}/teams/${teamId}/members`, token, (m) => m.user_id),
  addMember: (token: string, orgId: string, teamId: string, userId: string) =>
    authed<TeamMember>(`/orgs/${orgId}/teams/${teamId}/members`, token, {
      method: "POST",
      body: JSON.stringify({ user_id: userId }),
    }),
  removeMember: (token: string, orgId: string, teamId: string, userId: string) =>
    authed<void>(`/orgs/${orgId}/teams/${teamId}/members/${userId}`, token, { method: "DELETE" }),
};

export interface WorkspaceRef {
  id: string;
  name: string;
}

/** What deleting your account would do to the workspaces you are in. */
export interface AccountDeletion {
  available: boolean; // the server can do it
  deletes: WorkspaceRef[]; // nobody else is in them
  leaves: WorkspaceRef[];
  blocked: (WorkspaceRef & { reason: "only_owner" | "paid_plan" })[]; // to be settled first
}

export const accountApi = {
  deletion: (token: string) => authed<AccountDeletion>("/me/deletion", token),
  /** Deletes the account of whoever the token belongs to. `email` is theirs, typed again. */
  remove: (token: string, email: string) => authed<void>("/me/deletion", token, { method: "POST", body: JSON.stringify({ email }) }),
};

export const workspaceApi = {
  rename: (token: string, orgId: string, name: string) =>
    authed<OrgWithRole>(`/orgs/${orgId}`, token, { method: "PATCH", body: JSON.stringify({ name }) }),
  remove: (token: string, orgId: string) => authed<void>(`/orgs/${orgId}`, token, { method: "DELETE" }),
};

// ---------- audit log (admins and owners only) ----------

export interface AuditEntry {
  id: string;
  action: string; // e.g. "member.role_changed"
  actor_id: string | null;
  actor_email: string | null;
  actor_name: string | null;
  target_type: string | null;
  target_id: string | null;
  details: Record<string, unknown> | null;
  request_id: string | null;
  created_at: string;
}

export interface AuditPage {
  items: AuditEntry[];
  next_before: string | null;
}

export const auditApi = {
  list: (token: string, orgId: string, before?: string) =>
    authed<AuditPage>(`/orgs/${orgId}/audit-log${before ? `?before=${encodeURIComponent(before)}` : ""}`, token),
};


// ---------- task history: plans and drafts that ran (never their text) ----------

export type TaskKind = "issue_plan" | "test_draft" | "doc_draft";

export interface Task {
  id: string;
  kind: TaskKind;
  status: "done" | "failed";
  error: string | null; // the API's own message, when it failed
  repository_id: string | null; // null once the repository was removed
  repository: string;
  path: string | null; // drafts
  issue_id: string | null; // plans
  issue_number: number | null;
  issue_title: string | null;
  user_id: string | null;
  user_name: string | null;
  user_email: string | null;
  confidence: string | null;
  items: number | null; // plan steps, test cases or doc entries
  model: string | null;
  input_tokens: number;
  output_tokens: number;
  duration_ms: number;
  created_at: string;
}

export interface TaskPage {
  items: Task[];
  next_before: string | null;
}

export interface TaskFilters {
  kind?: TaskKind;
  repositoryId?: string;
  mine?: boolean;
  failed?: boolean;
  before?: string;
}

export const taskApi = {
  list: (token: string, orgId: string, f: TaskFilters = {}) => {
    const params = new URLSearchParams();
    if (f.kind) params.set("kind", f.kind);
    if (f.repositoryId) params.set("repository_id", f.repositoryId);
    if (f.mine) params.set("mine", "true");
    if (f.failed) params.set("failed", "true");
    if (f.before) params.set("before", f.before);
    const qs = params.toString();
    return authed<TaskPage>(`/orgs/${orgId}/tasks${qs ? `?${qs}` : ""}`, token);
  },
};

// ---------- assistant conversations ----------

export interface Conversation {
  id: string;
  title: string;
  repository_id: string | null;
  repository: string | null;
  message_count: number;
  created_at: string;
  updated_at: string;
}

export interface AssistantMessage {
  id: string;
  role: "user" | "assistant";
  content: string; // assistant answers are Markdown with [n] citations
  citations: AskCitation[];
  confidence: "high" | "medium" | "low" | null;
  missing_context: string | null;
  sources_considered: number | null;
  model: string | null;
  input_tokens: number;
  output_tokens: number;
  created_at: string;
}

export interface ConversationDetail extends Conversation {
  messages: AssistantMessage[];
  follow_up_turns?: number; // earlier questions and answers a new question takes along (0: none)
}

export const conversationApi = {
  list: (token: string, orgId: string, opts: { limit?: number; offset?: number } = {}) =>
    authed<Conversation[]>(`/orgs/${orgId}/conversations${query(opts)}`, token),
  create: (token: string, orgId: string, repositoryId?: string) =>
    authed<Conversation>(`/orgs/${orgId}/conversations`, token, {
      method: "POST",
      body: JSON.stringify(repositoryId ? { repository_id: repositoryId } : {}),
    }),
  get: (token: string, orgId: string, conversationId: string) =>
    authed<ConversationDetail>(`/orgs/${orgId}/conversations/${conversationId}`, token),
  remove: (token: string, orgId: string, conversationId: string) =>
    authed<void>(`/orgs/${orgId}/conversations/${conversationId}`, token, { method: "DELETE" }),
  ask: (token: string, orgId: string, conversationId: string, question: string) =>
    authed<{ user: AssistantMessage; assistant: AssistantMessage }>(
      `/orgs/${orgId}/conversations/${conversationId}/messages`,
      token,
      { method: "POST", body: JSON.stringify({ question }) },
    ),
  regenerate: (token: string, orgId: string, conversationId: string, messageId: string) =>
    authed<AssistantMessage>(
      `/orgs/${orgId}/conversations/${conversationId}/messages/${messageId}/regenerate`,
      token,
      { method: "POST" },
    ),
};

// ---------- dependency graph ----------

export type GraphLinkKind = "internal" | "external" | "unresolved";

export interface GraphSummary {
  index_status: IndexStatus;
  commit_sha: string | null; // the snapshot the graph describes
  indexed_files: number;
  analyzed_files: number; // indexed files in a language whose imports are read
  languages: string[];
  internal_links: number;
  unresolved_links: number;
  hotspots: { path: string; imported_by: number }[];
  external: { name: string; files: number }[];
  cycle_count: number;
  cycles: { files: string[]; size: number; truncated: boolean }[];
}

export interface GraphFile {
  path: string;
  language: string | null;
  analyzed: boolean; // false: its language is not read, so empty lists mean "unknown"
  commit_sha: string | null;
  imports: { spec: string; line: number; kind: GraphLinkKind; path: string | null }[];
  imported_by: { path: string; line: number }[];
  impact: {
    direct: number;
    total: number;
    files: { path: string; depth: number }[];
    truncated: boolean;
  };
}

export const graphApi = {
  summary: (token: string, orgId: string, repoId: string) =>
    authed<GraphSummary>(`/orgs/${orgId}/repos/${repoId}/graph`, token),
  file: (token: string, orgId: string, repoId: string, path: string) =>
    authed<GraphFile>(`/orgs/${orgId}/repos/${repoId}/graph/file${query({ path })}`, token),
};

/** Proposed tests for one file, for a person to read. DevPilot never runs, stores or posts them. */
export interface TestDraft {
  repository_id: string;
  repository: string;
  path: string; // the file under test
  ref: string; // the branch it was read from
  framework: string;
  test_path: string | null; // where the tests would go; null when the suggestion was unusable
  test_path_note: string | null;
  test_path_exists: boolean;
  code: string;
  code_truncated: boolean;
  withheld_code_lines: number;
  source_withheld_lines: number;
  source_truncated: boolean;
  syntax: "ok" | "error" | "not_checked";
  syntax_error: string | null;
  targets: { name: string; found: boolean }[];
  cases: { name: string; checks: string }[]; // checks: Markdown with [n] citations
  assumptions: string[];
  warnings: string[];
  confidence: "high" | "medium" | "low";
  citations: AskCitation[];
  sources_considered: number;
  model: string;
  input_tokens: number;
  output_tokens: number;
}

export const testDraftApi = {
  draft: (token: string, orgId: string, repoId: string, path: string) =>
    authed<TestDraft>(`/orgs/${orgId}/repos/${repoId}/test-draft`, token, {
      method: "POST",
      body: JSON.stringify({ path }),
    }),
};

/** Proposed documentation for one file, for a person to read. DevPilot never stores or posts it. */
export interface DocDraft {
  repository_id: string;
  repository: string;
  path: string;
  ref: string; // the branch it was read from
  language: string | null;
  overview: string; // Markdown with [n] citations
  entries: {
    name: string;
    kind: "module" | "class" | "function" | "method" | "constant" | "type" | "other";
    line: number | null; // where the server found it in the file; null when it isn't there
    summary: string; // Markdown with [n] citations
    comment: string; // the doc comment to paste
    comment_ok: boolean; // only a comment in the file's language
    comment_note: string | null;
  }[];
  withheld_comment_lines: number;
  source_withheld_lines: number;
  source_truncated: boolean;
  confidence: "high" | "medium" | "low";
  citations: AskCitation[];
  sources_considered: number;
  model: string;
  input_tokens: number;
  output_tokens: number;
}

export const docDraftApi = {
  draft: (token: string, orgId: string, repoId: string, path: string) =>
    authed<DocDraft>(`/orgs/${orgId}/repos/${repoId}/doc-draft`, token, {
      method: "POST",
      body: JSON.stringify({ path }),
    }),
};

// ---------- plans and billing (docs/BILLING.md) ----------

export type PlanName = "free" | "starter" | "team";
export type BillingInterval = "month" | "year";

export interface PlanLimits {
  members: number;
  repos: number;
  daily_tokens: number;
  daily_requests: number;
}

export interface PlanInfo {
  name: PlanName;
  price_label: string;
  limits: PlanLimits;
  available: boolean;
}

export interface Billing {
  enabled: boolean;
  plan: PlanName;
  status: string | null;
  interval: BillingInterval | null;
  renews_at: string | null;
  cancel_at: string | null;
  limits: PlanLimits | null;
  usage: { members: number; repos: number; tokens_today: number; requests_today: number };
  plans: PlanInfo[];
  checkout: { environment: "sandbox" | "production"; client_token: string } | null;
  can_manage: boolean;
}

export const billingApi = {
  get: (token: string, orgId: string) => authed<Billing>(`/orgs/${orgId}/billing`, token),
  checkout: (token: string, orgId: string, plan: Exclude<PlanName, "free">, interval: BillingInterval) =>
    authed<{ transaction_id: string }>(`/orgs/${orgId}/billing/checkout`, token, {
      method: "POST",
      body: JSON.stringify({ plan, interval }),
    }),
  changePlan: (token: string, orgId: string, plan: Exclude<PlanName, "free">, interval: BillingInterval) =>
    authed<{ status: string }>(`/orgs/${orgId}/billing/plan`, token, {
      method: "POST",
      body: JSON.stringify({ plan, interval }),
    }),
  portal: (token: string, orgId: string) =>
    authed<{ url: string }>(`/orgs/${orgId}/billing/portal`, token, { method: "POST" }),
};
