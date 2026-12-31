import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RepoPage } from "@/components/repositories/repo-page";
import { ORG, pull, renderWithQuery, repo } from "./helpers";

const reposGet = vi.fn();
const commits = vi.fn();
const issues = vi.fn();
const startIndex = vi.fn();
const pulls = vi.fn();
const setAutoReview = vi.fn();
const setBriefComments = vi.fn();
const graph = vi.fn();
let search = "";
let role: "owner" | "admin" | "member" | "viewer" = "owner";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(search) }));
vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/components/shell/workspace-provider", () => ({
  useWorkspace: () => ({ me: {}, orgs: [], org: { ...ORG, role }, select: vi.fn() }),
}));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    orgApi: { ...actual.orgApi, repos: (...a: unknown[]) => reposGet(...a) },
    codeApi: { ...actual.codeApi, startIndex: (...a: unknown[]) => startIndex(...a) },
    repoApi: {
      commits: (...a: unknown[]) => commits(...a),
      setAutoReview: (...a: unknown[]) => setAutoReview(...a),
      setBriefComments: (...a: unknown[]) => setBriefComments(...a),
    },
    graphApi: { ...actual.graphApi, summary: (...a: unknown[]) => graph(...a) },
    issueApi: { list: (...a: unknown[]) => issues(...a) },
    reviewApi: { ...actual.reviewApi, list: (...a: unknown[]) => pulls(...a) },
  };
});

beforeEach(() => {
  search = "";
  role = "owner";
  reposGet.mockReset().mockResolvedValue([repo({ id: "repo-1" }), repo({ id: "repo-2", full_name: "acme/api" })]);
  commits.mockReset().mockResolvedValue([]);
  issues.mockReset().mockResolvedValue([]);
  pulls.mockReset().mockResolvedValue([]);
  graph.mockReset();
  startIndex.mockReset().mockResolvedValue({});
  setAutoReview.mockReset().mockResolvedValue({ repository_id: "repo-1", enabled: true });
  setBriefComments.mockReset().mockResolvedValue({ repository_id: "repo-1", enabled: true });
});

describe("<RepoPage>", () => {
  it("shows the repository's name, description and facts from real data", async () => {
    reposGet.mockResolvedValue([repo({ id: "repo-1", private: true, language: "Go", default_branch: "trunk", open_issues: 9 })]);
    renderWithQuery(<RepoPage repoId="repo-1" />);
    expect(await screen.findByRole("heading", { name: "acme/web" })).toBeInTheDocument();
    expect(screen.getByText("The web app")).toBeInTheDocument();
    expect(screen.getByText("private")).toBeInTheDocument();
    expect(screen.getByText("Go")).toBeInTheDocument();
    expect(screen.getByText("trunk")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open on GitHub" })).toHaveAttribute("href", "https://github.com/acme/web");
    expect(screen.getByRole("link", { name: "Open on GitHub" })).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("has bookmarkable tabs with counts and marks the current one", async () => {
    renderWithQuery(<RepoPage repoId="repo-1" />);
    await screen.findByRole("heading", { name: "acme/web" });
    const nav = screen.getByRole("navigation", { name: "Repository sections" });
    expect(screen.getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Overview" })).toHaveAttribute("href", "/repositories/repo-1");
    expect(screen.getByRole("link", { name: /Commits/ })).toHaveAttribute("href", "/repositories/repo-1?tab=commits");
    expect(nav).toHaveTextContent("Pull requests2");
    expect(nav).toHaveTextContent("Issues3");
    expect(screen.getByRole("link", { name: "Dependencies" })).toHaveAttribute("href", "/repositories/repo-1?tab=dependencies");
  });

  it("falls back to the overview for an unknown tab", async () => {
    search = "tab=nonsense";
    renderWithQuery(<RepoPage repoId="repo-1" />);
    await screen.findByRole("heading", { name: "acme/web" });
    expect(screen.getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
  });

  it("says when the repository isn't in this workspace", async () => {
    renderWithQuery(<RepoPage repoId="someone-elses" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Repository not found in this workspace.");
    expect(screen.getByRole("link", { name: /Repositories/ })).toHaveAttribute("href", "/repositories");
  });

  it("lets members start indexing from the overview", async () => {
    const user = userEvent.setup();
    renderWithQuery(<RepoPage repoId="repo-1" />);
    await user.click(await screen.findByRole("button", { name: /Index/ }));
    await waitFor(() => expect(startIndex).toHaveBeenCalledWith("token", "org-1", "repo-1"));
  });

  it("opens with the files most others import once there is a map", async () => {
    const base = repo({ id: "repo-1" });
    reposGet.mockResolvedValue([{ ...base, index: { ...base.index, status: "ready", mapped_at: "2026-12-13T08:01:00Z" } }]);
    graph.mockResolvedValue({
      index_status: "ready", commit_sha: null, indexed_files: 9, analyzed_files: 9, languages: ["python"], internal_links: 12, unresolved_links: 0,
      hotspots: Array.from({ length: 8 }, (_, i) => ({ path: `app/file${i}.py`, imported_by: 9 - i })), external: [], cycle_count: 0, cycles: [],
    });
    renderWithQuery(<RepoPage repoId="repo-1" />);
    const top = await screen.findByRole("region", { name: "Most depended-on files" });
    expect(await within(top).findByRole("link", { name: "app/file0.py" })).toHaveAttribute("href", "/repositories/repo-1?tab=dependencies&file=app%2Ffile0.py");
    expect(within(top).getAllByRole("listitem")).toHaveLength(5); // the rest are on the map's own page
    expect(within(top).getAllByRole("listitem")[0]).toHaveTextContent("in 9 files");
    expect(screen.getByRole("region", { name: "Code index" })).toBeInTheDocument();
  });

  it("asks for no map before there is one", async () => {
    renderWithQuery(<RepoPage repoId="repo-1" />);
    expect(await screen.findByRole("heading", { name: "See what a change here can reach" })).toBeInTheDocument();
    expect(graph).not.toHaveBeenCalled();
  });

  it("links what is open to its tab, and a failing CI to the failed runs", async () => {
    reposGet.mockResolvedValue([repo({ id: "repo-1", ci: "failing", open_pull_requests: 1, open_issues: 0 })]);
    renderWithQuery(<RepoPage repoId="repo-1" />);
    const open = await screen.findByRole("navigation", { name: "What is open" });
    expect(within(open).getByRole("link", { name: "1 open pull request" })).toHaveAttribute("href", "/repositories/repo-1?tab=pulls");
    expect(within(open).getByRole("link", { name: "0 open issues" })).toHaveAttribute("href", "/repositories/repo-1?tab=issues");
    expect(within(open).getByRole("link", { name: "See the failed runs" })).toHaveAttribute("href", "/ci-cd");
  });

  it("doesn't offer indexing to viewers", async () => {
    role = "viewer";
    renderWithQuery(<RepoPage repoId="repo-1" />);
    await screen.findByRole("heading", { name: "acme/web" });
    expect(screen.queryByRole("button", { name: /Index/ })).not.toBeInTheDocument();
  });

  it("shows automatic reviews as off and lets an admin turn them on", async () => {
    role = "admin";
    const user = userEvent.setup();
    renderWithQuery(<RepoPage repoId="repo-1" />);
    const card = await screen.findByRole("region", { name: "Automatic reviews" });
    expect(within(card).getByText("Off")).toBeInTheDocument();
    expect(within(card).getByRole("switch", { name: "Automatic reviews" })).toHaveAttribute("aria-checked", "false");
    expect(within(card).getByText(/nothing is posted to GitHub/)).toBeInTheDocument();
    await user.click(within(card).getByRole("switch"));
    await waitFor(() => expect(setAutoReview).toHaveBeenCalledWith("token", "org-1", "repo-1", true));
    await waitFor(() => expect(reposGet).toHaveBeenCalledTimes(2)); // the list is reloaded to show the new state
  });

  it("lets an admin turn automatic reviews off again", async () => {
    reposGet.mockResolvedValue([repo({ id: "repo-1", auto_review: true })]);
    const user = userEvent.setup();
    renderWithQuery(<RepoPage repoId="repo-1" />);
    const card = await screen.findByRole("region", { name: "Automatic reviews" });
    await user.click(within(card).getByRole("switch"));
    await waitFor(() => expect(setAutoReview).toHaveBeenCalledWith("token", "org-1", "repo-1", false));
  });

  it.each(["member", "viewer"] as const)("shows a %s the automatic review setting without a switch", async (r) => {
    role = r;
    reposGet.mockResolvedValue([repo({ id: "repo-1", auto_review: true })]);
    renderWithQuery(<RepoPage repoId="repo-1" />);
    const card = await screen.findByRole("region", { name: "Automatic reviews" });
    expect(within(card).getByText("On")).toBeInTheDocument();
    expect(within(card).getByText("Only admins can change this.")).toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  });

  it("lets an admin allow posting briefs, and says nothing is posted by itself", async () => {
    role = "admin";
    const user = userEvent.setup();
    renderWithQuery(<RepoPage repoId="repo-1" />);
    const card = await screen.findByRole("region", { name: "Posting briefs to GitHub" });
    expect(within(card).getByText("Off")).toBeInTheDocument();
    expect(within(card).getByText(/Nothing is posted by itself/)).toBeInTheDocument();
    await user.click(within(card).getByRole("switch"));
    await waitFor(() => expect(setBriefComments).toHaveBeenCalledWith("token", "org-1", "repo-1", true));
    expect(setAutoReview).not.toHaveBeenCalled();
  });

  it("says why the switch didn't change", async () => {
    const { ApiError } = await import("@/lib/api");
    setAutoReview.mockRejectedValue(new ApiError("Only admins can change this setting.", 403));
    const user = userEvent.setup();
    renderWithQuery(<RepoPage repoId="repo-1" />);
    const card = await screen.findByRole("region", { name: "Automatic reviews" });
    await user.click(within(card).getByRole("switch"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Only admins can change this setting.");
    expect(within(card).getByRole("switch")).toHaveAttribute("aria-checked", "false"); // back to what the server holds
  });

  it("lists commits and loads more pages", async () => {
    search = "tab=commits";
    const page = Array.from({ length: 30 }, (_, i) => ({
      sha: `${i}`.padStart(40, "a"), message: `Commit ${i}`, author: "ada", repository: "acme/web",
      committed_at: new Date().toISOString(), url: `https://github.com/acme/web/commit/${i}`,
    }));
    commits.mockResolvedValueOnce(page).mockResolvedValueOnce([{ ...page[0], sha: "b".repeat(40), message: "Older commit" }]);
    const user = userEvent.setup();
    renderWithQuery(<RepoPage repoId="repo-1" />);
    expect(await screen.findByRole("link", { name: "Commit 0" })).toHaveAttribute("href", "https://github.com/acme/web/commit/0");
    expect(screen.getAllByText("aaaaaaa").length).toBeGreaterThan(0); // 7-character short hash
    expect(screen.queryByText("30 commits")).not.toBeInTheDocument(); // the day may go on in the next page
    await user.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByText("Older commit")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Today/ })).toHaveTextContent("31 commits");
    expect(commits).toHaveBeenLastCalledWith("token", "org-1", "repo-1", { limit: 30, offset: 30 });
  });

  it("explains an empty commit list", async () => {
    search = "tab=commits";
    renderWithQuery(<RepoPage repoId="repo-1" />);
    expect(await screen.findByText(/No commits stored yet/)).toBeInTheDocument();
  });

  it("lists this repository's issues, filtered by state and search", async () => {
    search = "tab=issues";
    issues.mockResolvedValue([
      { id: "i1", repository_id: "repo-1", repository: "acme/web", number: 4, title: "Crash on login", state: "closed",
        author: "ada", comments: 1, html_url: "https://github.com/acme/web/issues/4",
        created_at: null, updated_at: new Date().toISOString() },
    ]);
    const user = userEvent.setup();
    renderWithQuery(<RepoPage repoId="repo-1" />);
    const item = (await screen.findByRole("link", { name: "Crash on login" })).closest("li")!;
    expect(within(item).getByText("closed")).toBeInTheDocument(); // the badge, not the filter button
    expect(within(item).getByText(/1 comment\b/)).toBeInTheDocument();
    expect(issues).toHaveBeenCalledWith("token", "org-1", "open", { repoId: "repo-1", q: "", limit: 30, offset: 0 });
    await user.click(screen.getByRole("button", { name: "Closed" }));
    await waitFor(() => expect(issues).toHaveBeenLastCalledWith("token", "org-1", "closed", expect.anything()));
    await user.type(screen.getByLabelText("Search issues"), "crash");
    await waitFor(() => expect(issues).toHaveBeenLastCalledWith("token", "org-1", "closed", expect.objectContaining({ q: "crash" })));
  });

  it("shows this repository's pull requests with review actions", async () => {
    search = "tab=pulls";
    pulls.mockResolvedValue([pull({ repository_id: "repo-1" })]);
    renderWithQuery(<RepoPage repoId="repo-1" />);
    expect(await screen.findByRole("link", { name: "Fix login redirect" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review" })).toBeInTheDocument();
    expect(pulls).toHaveBeenCalledWith("token", "org-1", "open", expect.objectContaining({ repoId: "repo-1" }));
  });
});
