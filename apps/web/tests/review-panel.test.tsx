import { useQuery } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ReviewPanel } from "@/components/review-panel";
import type { Finding, Review } from "@/lib/api";
import { reviewToMarkdown } from "@/lib/review-markdown";
import { pull, renderWithQuery } from "./helpers";

const get = vi.fn();
const setFinding = vi.fn();

vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, reviewApi: { ...actual.reviewApi, get: (...a: unknown[]) => get(...a), setFinding: (...a: unknown[]) => setFinding(...a) } };
});

const review = (over: Partial<Review> = {}): Review => ({
  id: "rev-1", pull_request_id: "pr-1", status: "ready", risk: "low", summary: "Renames a helper.",
  notes: "Reviewed 1 of 1 changed files.", head_sha: "c".repeat(40), model: "m", files_total: 1, files_reviewed: 1,
  input_tokens: 10, output_tokens: 5, queued_at: null, finished_at: null, error: null, stale: false,
  automatic: false, findings: [], ...over,
});
const unread = review({
  risk: null, files_reviewed: 0, model: null, input_tokens: 0, output_tokens: 0,
  summary: "There was nothing to review.", notes: "Reviewed 0 of 1 changed files.",
});

const finding = (over: Partial<Finding> = {}): Finding => ({
  id: "f1", file: "app/auth.py", start_line: 11, end_line: 12, category: "bug", severity: "high", confidence: "high",
  title: "Retries forever", explanation: "It never stops.", suggestion: "Stop after three.", origin: "ai", status: "open", ...over,
});

const show = (data: Review, props: Partial<React.ComponentProps<typeof ReviewPanel>> = {}) => {
  get.mockResolvedValue(data);
  renderWithQuery(<ReviewPanel orgId="org-1" row={pull()} canEdit {...props} />);
};

beforeEach(() => {
  get.mockReset();
  setFinding.mockReset().mockResolvedValue({});
});

describe("<ReviewPanel>", () => {
  it("says that nothing was found in what was read, and that this isn't approval", async () => {
    show(review());
    expect(await screen.findByText(/No problems found in the code that was reviewed\. That isn’t a sign the change is safe/)).toBeInTheDocument();
    expect(screen.getByText("Renames a helper.")).toBeInTheDocument();
  });

  it("puts the most serious finding first, with its place and what was checked", async () => {
    show(review({ findings: [finding({ id: "a", severity: "low", title: "Small", start_line: 0, end_line: 0 }), finding({ id: "b", severity: "critical", title: "Big" })] }));
    const [first, second] = await screen.findAllByRole("listitem");
    expect(within(first).getByRole("heading", { name: "Big" })).toBeInTheDocument();
    expect(within(first).getByText("Critical")).toBeInTheDocument();
    expect(within(first).getByText("Location checked against the diff")).toBeInTheDocument();
    expect(within(first).getByRole("link", { name: /app\/auth\.py:11-12/ })).toHaveAttribute("href", expect.stringContaining("/app/auth.py#L11-L12"));
    expect(within(second).getByText("About the whole file")).toBeInTheDocument();
  });

  it("dismisses a finding and brings it back with one press", async () => {
    const user = userEvent.setup();
    show(review({ findings: [finding()] }));
    const button = await screen.findByRole("button", { name: "Dismiss" });
    get.mockResolvedValue(review({ findings: [finding({ status: "dismissed" })] }));
    await user.click(button);
    expect(setFinding).toHaveBeenCalledWith("token", "org-1", "f1", "dismissed");
    expect(await screen.findByText(/Dismissed “Retries forever”/)).toBeInTheDocument();
    expect(screen.getByText("No open findings.")).toBeInTheDocument();
    get.mockResolvedValue(review({ findings: [finding()] }));
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(setFinding).toHaveBeenLastCalledWith("token", "org-1", "f1", "open");
    expect(await screen.findByRole("heading", { name: "Retries forever" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument());
  });

  it("brings the page's own numbers up to date after a dismissal, without asking GitHub for the diff again", async () => {
    const pullAgain = vi.fn().mockResolvedValue("pull");
    const filesAgain = vi.fn().mockResolvedValue("files");
    const Page = () => {
      useQuery({ queryKey: ["org", "org-1", "pull-request", "pr-1"], queryFn: pullAgain });
      useQuery({ queryKey: ["org", "org-1", "pull-request", "pr-1", "files"], queryFn: filesAgain });
      return <ReviewPanel orgId="org-1" row={pull()} canEdit />;
    };
    get.mockResolvedValue(review({ findings: [finding()] }));
    renderWithQuery(<Page />);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(pullAgain).toHaveBeenCalledTimes(2));
    expect(filesAgain).toHaveBeenCalledOnce();
  });

  it("asks to show a finding in the diff, also for people who can't dismiss it", async () => {
    const onShowInDiff = vi.fn();
    show(review({ findings: [finding()] }), { canEdit: false, onShowInDiff });
    await userEvent.setup().click(await screen.findByRole("button", { name: "See it in the diff" }));
    expect(onShowInDiff).toHaveBeenCalledWith(finding());
    expect(screen.queryByRole("button", { name: "Dismiss" })).not.toBeInTheDocument();
  });

  it("can load a review again that didn't arrive", async () => {
    get.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(review());
    renderWithQuery(<ReviewPanel orgId="org-1" row={pull()} canEdit />);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Renames a helper.")).toBeInTheDocument();
  });

  it("says why a review failed, was cancelled or isn't finished", async () => {
    show(review({ status: "failed", error: "The model was busy." }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The review failed: The model was busy.");
    show(review({ status: "cancelled" }));
    expect(await screen.findByText("This review was cancelled.")).toBeInTheDocument();
    show(review({ status: "running" }));
    expect(await screen.findByText("Reviewing the changes…")).toBeInTheDocument();
  });

  it("never reads as approval when no file could be reviewed", async () => {
    show(unread);
    expect(await screen.findByText("Not reviewed")).toBeInTheDocument();
    expect(screen.getByText(/says nothing about whether the change is safe/)).toBeInTheDocument();
    expect(screen.queryByText(/No problems found/)).not.toBeInTheDocument();
  });
});

describe("a review copied as Markdown", () => {
  it("says not reviewed instead of a risk when no file could be reviewed", () => {
    expect(reviewToMarkdown(pull(), unread)).toContain("**Not reviewed** · **Findings:** 0");
    expect(reviewToMarkdown(pull(), review())).toContain("**Risk:** low");
  });
});
