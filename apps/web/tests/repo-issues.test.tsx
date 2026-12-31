import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RepoIssues } from "@/components/repositories/repo-issues";
import { ApiError, type IssuePlan, type IssueRow } from "@/lib/api";
import { planMarkdown } from "@/lib/issue-plan";
import { renderWithQuery, repo } from "./helpers";

const list = vi.fn();
const plan = vi.fn();

vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    issueApi: { ...actual.issueApi, list: (...a: unknown[]) => list(...a), plan: (...a: unknown[]) => plan(...a) },
  };
});

const SHA = "c".repeat(40);

const issue = (over: Partial<IssueRow> = {}): IssueRow => ({
  id: "iss-1", repository_id: "repo-1", repository: "acme/web", number: 12, title: "Login should retry",
  state: "open", author: "ada", comments: 1, html_url: "https://github.com/acme/web/issues/12",
  created_at: null, updated_at: null, ...over,
});

const aPlan = (over: Partial<IssuePlan> = {}): IssuePlan => ({
  issue_id: "iss-1", repository: "acme/web", number: 12, title: "Login should retry",
  html_url: "https://github.com/acme/web/issues/12",
  summary: "Retry inside `login` [1]. <b>not bold</b>",
  steps: [
    { title: "Wrap the call", detail: "Retry twice in [1]." },
    { title: "Add a test", detail: "Next to [2]." },
  ],
  risks: ["Billing [2] calls login too."],
  open_questions: ["How many retries?"],
  confidence: "medium",
  citations: [
    { n: 1, repository_id: "repo-1", repository: "acme/web", path: "src/auth.ts", start_line: 3, end_line: 9, symbol: "login", score: 0.9, commit_sha: SHA },
    { n: 2, repository_id: "repo-1", repository: "acme/web", path: "src/billing.ts", start_line: 1, end_line: 4, symbol: null, score: 0.8, commit_sha: null },
  ],
  sources_considered: 6, withheld_lines: 1, model: "fake-model", input_tokens: 10, output_tokens: 5,
  ...over,
});

beforeEach(() => {
  list.mockReset().mockResolvedValue([issue(), issue({ id: "iss-2", number: 13, title: "Dark mode" })]);
  plan.mockReset().mockResolvedValue(aPlan());
});

describe("<RepoIssues> planning", () => {
  it("offers no Plan button to people who can't plan", async () => {
    renderWithQuery(<RepoIssues orgId="org-1" repo={repo()} canPlan={false} />);
    expect(await screen.findByRole("link", { name: "Login should retry" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Plan issue/ })).not.toBeInTheDocument();
  });

  it("plans one issue on click and shows steps, risks, questions and exact-commit sources", async () => {
    const user = userEvent.setup();
    renderWithQuery(<RepoIssues orgId="org-1" repo={repo()} canPlan />);
    await user.click(await screen.findByRole("button", { name: "Plan issue #12" }));

    expect(plan).toHaveBeenCalledWith("token", "org-1", "iss-1");
    const card = await screen.findByRole("article", { name: "Plan for issue #12" });
    expect(within(card).getByText("Wrap the call")).toBeInTheDocument();
    expect(within(card).getByText("How many retries?")).toBeInTheDocument();
    expect(within(card).getByText("medium")).toBeInTheDocument();
    expect(within(card).getByText(/<b>not bold<\/b>/)).toBeInTheDocument(); // text, never markup
    expect(card.querySelector("b")).toBeNull();
    expect(within(card).getByRole("link", { name: "src/auth.ts:3-9" })).toHaveAttribute(
      "href", `https://github.com/acme/web/blob/${SHA}/src/auth.ts#L3-L9`,
    );
    expect(within(card).getByRole("link", { name: "src/billing.ts:1-4" })).toHaveAttribute(
      "href", "https://github.com/acme/web/blob/main/src/billing.ts#L1-L4",
    );
    expect(within(card).getByText(/1 line of the issue looked like a credential/)).toBeInTheDocument();
    expect(within(card).getByText(/Nothing was posted to GitHub/)).toBeInTheDocument();
    expect(screen.getAllByRole("article")).toHaveLength(1); // only under the issue that was planned

    await user.click(within(card).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
  });

  it("marks only a low confidence, and never a high one as good: it is the model's own guess", async () => {
    const user = userEvent.setup();
    plan.mockResolvedValueOnce(aPlan({ confidence: "high" })).mockResolvedValueOnce(aPlan({ confidence: "low" }));
    renderWithQuery(<RepoIssues orgId="org-1" repo={repo()} canPlan />);
    await user.click(await screen.findByRole("button", { name: "Plan issue #12" }));
    expect((await screen.findByText("high")).className).not.toMatch(/success/);
    await user.click(screen.getByRole("button", { name: "Plan issue #12" }));
    expect(await screen.findByText("low")).toHaveClass("text-warning");
  });

  it("says why a plan could not be made", async () => {
    plan.mockRejectedValue(new ApiError("acme/web isn't indexed yet. Index it first, then plan this issue.", 409));
    const user = userEvent.setup();
    renderWithQuery(<RepoIssues orgId="org-1" repo={repo()} canPlan />);
    await user.click(await screen.findByRole("button", { name: "Plan issue #13" }));
    expect(await screen.findByText(/isn't indexed yet/)).toBeInTheDocument();
  });
});

describe("planMarkdown", () => {
  it("turns the plan into Markdown with file references instead of citation numbers", () => {
    const md = planMarkdown(aPlan());
    expect(md).toContain("## Plan for acme/web#12: Login should retry");
    expect(md).toContain("Retry inside `login` (src/auth.ts:3-9).");
    expect(md).toContain("1. **Wrap the call**\n   Retry twice in (src/auth.ts:3-9).");
    expect(md).toContain("### Risks\n\n- Billing (src/billing.ts:1-4) calls login too.");
    expect(md).toContain("### Open questions\n\n- How many retries?");
    expect(md).toContain("confidence: medium");
  });

  it("leaves out empty sections", () => {
    const md = planMarkdown(aPlan({ steps: [], risks: [], open_questions: [] }));
    expect(md).not.toContain("### Steps");
    expect(md).not.toContain("### Risks");
    expect(md).not.toContain("### Open questions");
  });
});
