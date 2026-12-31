import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DashboardHome } from "@/components/dashboard-home";
import { ApiError, type DashboardData } from "@/lib/api";
import { ME, ORG, pull, renderWithQuery } from "./helpers";

let currentOrg: typeof ORG | null = ORG;
const dashboardGet = vi.fn();
const usageGet = vi.fn();
const createOrg = vi.fn();
const pulls = vi.fn();

vi.mock("recharts", () => {
  const Box = ({ children }: { children?: React.ReactNode }) => <div data-testid="chart">{children}</div>;
  return {
    ResponsiveContainer: Box, BarChart: Box, Bar: Box, CartesianGrid: Box,
    XAxis: Box, YAxis: Box, Tooltip: Box, Legend: Box,
  };
});
vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/components/shell/workspace-provider", () => ({
  useWorkspace: () => ({ me: { ...ME }, orgs: currentOrg ? [currentOrg] : [], org: currentOrg, select: vi.fn() }),
}));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    dashboardApi: { get: (...a: unknown[]) => dashboardGet(...a) },
    aiApi: { ...actual.aiApi, usage: (...a: unknown[]) => usageGet(...a) },
    orgApi: { ...actual.orgApi, repos: async () => [] },
    reviewApi: { ...actual.reviewApi, list: (...a: unknown[]) => pulls(...a) },
    authedApi: { ...actual.authedApi, createOrg: (...a: unknown[]) => createOrg(...a) },
  };
});

const EMPTY_USAGE = { by_day: [], calls_last_24h: 0, daily_limit: null };

function data(over: Partial<DashboardData> = {}): DashboardData {
  return {
    days: 14,
    since: "2026-11-05",
    github_connected: true,
    last_synced_at: new Date().toISOString(),
    stats: {
      repositories: 4, open_pull_requests: 2, open_issues: 3,
      reviews_completed: 5, ci_analyses_completed: 1, failed_runs: 2,
    },
    activity: [{ day: "2026-11-17", commits: 3, pull_requests_opened: 1 }],
    recent_pull_requests: [
      { id: "p1", repository: "acme/web", number: 7, title: "Fix login redirect", author: "ada",
        draft: false, html_url: "https://github.com/acme/web/pull/7", updated_at: new Date().toISOString() },
    ],
    recent_reviews: [
      { id: "r1", pull_request_id: "p1", repository: "acme/web", number: 7, title: "Fix login redirect",
        status: "ready", read_nothing: false, open_findings: 3, serious_findings: 1, finished_at: new Date().toISOString() },
    ],
    recent_failed_runs: [],
    open_issues: [],
    ...over,
  };
}

beforeEach(() => {
  currentOrg = ORG;
  dashboardGet.mockReset();
  usageGet.mockReset().mockResolvedValue(EMPTY_USAGE);
  createOrg.mockReset();
  pulls.mockReset().mockResolvedValue([]);
});

describe("<DashboardHome>", () => {
  it("asks you to create a workspace when you have none, and creates it", async () => {
    currentOrg = null;
    createOrg.mockResolvedValue({ id: "new" });
    const user = userEvent.setup();
    renderWithQuery(<DashboardHome />);
    expect(screen.getByText("Create your first workspace")).toBeInTheDocument();
    const create = screen.getByRole("button", { name: "Create" });
    expect(create).toBeDisabled(); // a name is required
    await user.type(screen.getByLabelText("Workspace name"), "Acme");
    await user.click(create);
    await waitFor(() => expect(createOrg).toHaveBeenCalledWith("token", "Acme"));
    expect(dashboardGet).not.toHaveBeenCalled();
  });

  it.each([
    ["has no workspace yet", null],
    ["hasn't connected GitHub yet", ORG],
  ])("offers the guide to someone who %s", async (_who, org) => {
    currentOrg = org;
    dashboardGet.mockResolvedValue(data({ github_connected: false }));
    renderWithQuery(<DashboardHome />);
    const guide = await screen.findByRole("link", { name: "Read the getting started guide" });
    expect(guide).toHaveAttribute("href", expect.stringMatching(/\/docs\/GETTING_STARTED\.md$/));
  });

  it("doesn't show the guide once GitHub is connected", async () => {
    dashboardGet.mockResolvedValue(data());
    renderWithQuery(<DashboardHome />);
    await screen.findByRole("region", { name: "Summary" });
    expect(screen.queryByRole("link", { name: /getting started/ })).not.toBeInTheDocument();
  });

  it("greets the person and says which workspace and how fresh it is", async () => {
    dashboardGet.mockResolvedValue(data());
    renderWithQuery(<DashboardHome />);
    expect(screen.getByRole("heading", { level: 1, name: /^Good (night|morning|afternoon|evening), Ada$/ })).toBeInTheDocument();
    expect(await screen.findByText(/Acme · 4 repositories · GitHub synced/)).toBeInTheDocument();
  });

  it("shows a Connect GitHub call to action when nothing is connected", async () => {
    dashboardGet.mockResolvedValue(data({ github_connected: false }));
    renderWithQuery(<DashboardHome />);
    const cta = await screen.findByRole("link", { name: "Connect GitHub" });
    expect(cta).toHaveAttribute("href", "/integrations");
    expect(screen.queryByRole("region", { name: "Summary" })).not.toBeInTheDocument(); // no fake numbers
  });

  it("shows the real numbers and lists", async () => {
    dashboardGet.mockResolvedValue(data());
    renderWithQuery(<DashboardHome />);
    const summary = await screen.findByRole("region", { name: "Summary" });
    const figure = (name: RegExp) => within(summary).getByRole("link", { name });
    expect(figure(/Open pull requests\s*2/)).toHaveAttribute("href", "/code-reviews");
    expect(figure(/AI reviews\s*5\s*last 14 days/)).toHaveAttribute("href", "/code-reviews");
    expect(figure(/Failed CI runs\s*2/)).toHaveAttribute("href", "/ci-cd");
    expect(screen.getByRole("link", { name: "Fix login redirect" })).toHaveAttribute("href", "/code-reviews/p1");
    expect(screen.getByText("1 of 3 serious")).toBeInTheDocument();
  });

  it("leads each failed run to its explanation, and each issue to GitHub in a new tab", async () => {
    const updated_at = new Date().toISOString();
    dashboardGet.mockResolvedValue(
      data({
        recent_failed_runs: [
          { id: "c1", repository: "acme/web", name: "CI", branch: "main", conclusion: "timed_out", html_url: null, updated_at, analysis_status: null },
          { id: "c2", repository: "acme/web", name: "Deploy", branch: "main", conclusion: "failure", html_url: null, updated_at, analysis_status: "ready" },
        ],
        open_issues: [{ id: "i1", repository: "acme/web", number: 4, title: "Slow search", author: "ada", comments: 1, html_url: "https://github.com/acme/web/issues/4", updated_at }],
      }),
    );
    renderWithQuery(<DashboardHome />);
    const run = await screen.findByRole("link", { name: "CI" });
    expect(run).toHaveAttribute("href", "/ci-cd/c1");
    expect(run.closest("li")).toHaveTextContent("timed out");
    expect(screen.getByRole("link", { name: "Deploy" }).closest("li")).toHaveTextContent("Explained");
    const issue = screen.getByRole("link", { name: "Slow search" });
    expect(issue).toHaveAttribute("href", "https://github.com/acme/web/issues/4");
    expect(issue).toHaveAttribute("rel", "noopener noreferrer");
    expect(issue.closest("li")).toHaveTextContent("1 comment");
  });

  it("opens with what to read first", async () => {
    dashboardGet.mockResolvedValue(data());
    pulls.mockResolvedValue([pull({ id: "p9", title: "Add dark mode" })]);
    renderWithQuery(<DashboardHome />);
    const first = await screen.findByRole("region", { name: "What to read first" });
    expect(await within(first).findByRole("heading", { name: "Add dark mode" })).toBeInTheDocument();
  });

  it("sends each list's View all to the page that really lists those things", async () => {
    dashboardGet.mockResolvedValue(data());
    renderWithQuery(<DashboardHome />);
    await screen.findByRole("region", { name: "Summary" });
    const hrefs = screen.getAllByRole("link", { name: "View all" }).map((l) => l.getAttribute("href"));
    expect(hrefs).toEqual(["/code-reviews", "/ci-cd"]); // issues have no all-issues page
    expect(document.querySelector('a[href^="/orgs/"]')).toBeNull(); // the old page is gone
  });

  it("says a cancelled review was cancelled, not that it is in progress", async () => {
    dashboardGet.mockResolvedValue(
      data({
        recent_reviews: [
          { id: "r2", pull_request_id: "p2", repository: "acme/web", number: 9, title: "Add dark mode",
            status: "cancelled", read_nothing: false, open_findings: 0, serious_findings: 0, finished_at: new Date().toISOString() },
        ],
      }),
    );
    renderWithQuery(<DashboardHome />);
    expect((await screen.findByRole("link", { name: "Add dark mode" })).closest("li")).toHaveTextContent("acme/web #9cancelled");
    expect(screen.queryByText(/in progress/)).not.toBeInTheDocument();
  });

  it("says a review that had nothing to read is not a review", async () => {
    dashboardGet.mockResolvedValue(
      data({
        recent_reviews: [
          { id: "r3", pull_request_id: "p3", repository: "acme/web", number: 12, title: "Bump a package",
            status: "ready", read_nothing: true, open_findings: 0, serious_findings: 0, finished_at: new Date().toISOString() },
        ],
      }),
    );
    renderWithQuery(<DashboardHome />);
    expect((await screen.findByRole("link", { name: "Bump a package" })).closest("li")).toHaveTextContent("not reviewed (no file it could read)");
  });

  it("explains empty lists instead of leaving blanks", async () => {
    dashboardGet.mockResolvedValue(
      data({ recent_pull_requests: [], recent_reviews: [], activity: [{ day: "2026-11-17", commits: 0, pull_requests_opened: 0 }] }),
    );
    renderWithQuery(<DashboardHome />);
    expect(await screen.findByText(/No AI reviews yet/)).toBeInTheDocument();
    expect(screen.getByText("No failed runs. Nice.")).toBeInTheDocument();
    expect(screen.getByText("No open issues.")).toBeInTheDocument();
    expect(screen.getByText(/No commits or pull requests in the last 14 days/)).toBeInTheDocument();
    expect(await screen.findByText(/No AI requests in the last 14 days/)).toBeInTheDocument();
  });

  it("shows a safe message for unexpected errors, with a retry button", async () => {
    dashboardGet.mockRejectedValueOnce(new Error("internal detail that should not be shown"));
    dashboardGet.mockResolvedValue(data());
    const user = userEvent.setup();
    renderWithQuery(<DashboardHome />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn’t load the dashboard.");
    expect(alert).not.toHaveTextContent("internal detail");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("region", { name: "Summary" })).toBeInTheDocument();
  });

  it("shows the server's own message when the API explains the problem", async () => {
    dashboardGet.mockRejectedValue(new ApiError("Organization not found", 404));
    renderWithQuery(<DashboardHome />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Organization not found");
  });

  it("reloads for the period you pick", async () => {
    dashboardGet.mockResolvedValue(data());
    const user = userEvent.setup();
    renderWithQuery(<DashboardHome />);
    await screen.findByRole("region", { name: "Summary" });
    await user.click(screen.getByRole("button", { name: "30 days" }));
    await waitFor(() => expect(dashboardGet).toHaveBeenCalledWith("token", "org-1", 30));
    expect(screen.getByRole("button", { name: "30 days" })).toHaveAttribute("aria-pressed", "true");
  });
});
