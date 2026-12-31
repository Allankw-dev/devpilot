import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ReviewPage } from "@/components/code-reviews/review-page";
import type { ReviewBrief } from "@/lib/api";
import { ApiError } from "@/lib/api";
import { ORG, pull, renderWithQuery } from "./helpers";

const getPull = vi.fn();
const getBrief = vi.fn();
const start = vi.fn();
const cancel = vi.fn();
let role: "owner" | "viewer" = "owner";

vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/components/shell/workspace-provider", () => ({
  useWorkspace: () => ({ me: {}, orgs: [], org: { ...ORG, role }, select: vi.fn() }),
}));
vi.mock("@/components/review-panel", () => ({
  ReviewPanel: ({ canEdit }: { canEdit: boolean }) => <div>findings panel (edit: {String(canEdit)})</div>,
}));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    reviewApi: {
      ...actual.reviewApi,
      pull: (...a: unknown[]) => getPull(...a),
      start: (...a: unknown[]) => start(...a),
      cancel: (...a: unknown[]) => cancel(...a),
      get: async () => null,
      brief: (...a: unknown[]) => getBrief(...a),
    },
  };
});

const brief = (over: Partial<ReviewBrief> = {}): ReviewBrief => ({
  id: "rev-1", status: "ready", risk: "medium", open_findings: 2, serious_findings: 0,
  finished_at: new Date().toISOString(), stale: false, error: null, automatic: false, ...over,
});

beforeEach(() => {
  role = "owner";
  getPull.mockReset();
  start.mockReset().mockResolvedValue({});
  cancel.mockReset().mockResolvedValue({});
  getBrief.mockReset().mockResolvedValue({
    review_status: "none", review_stale: false, review_read_nothing: false, reviewed_commit: null, index_status: "none", indexed_commit: null,
    complete: true, findings: 0, unplaced_findings: 0, files: [],
  });
});

describe("<ReviewPage>", () => {
  it("puts the merge brief before the AI review", async () => {
    getPull.mockResolvedValue(pull({ review: brief() }));
    renderWithQuery(<ReviewPage prId="pr-1" />);
    const first = await screen.findByRole("heading", { name: "Merge brief" });
    const review = screen.getByRole("heading", { name: "AI review" });
    expect(first.compareDocumentPosition(review) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(getBrief).toHaveBeenCalledWith("token", "org-1", "pr-1");
  });

  it("shows the pull request, links to GitHub, and the findings panel", async () => {
    getPull.mockResolvedValue(pull({ review: brief() }));
    renderWithQuery(<ReviewPage prId="pr-1" />);
    expect(await screen.findByRole("heading", { name: "Fix login redirect" })).toBeInTheDocument();
    expect(screen.getByText(/acme\/web #7 · ada/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open on GitHub" })).toHaveAttribute("href", "https://github.com/acme/web/pull/7");
    expect(screen.getByText("findings panel (edit: true)")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Code reviews/ })).toHaveAttribute("href", "/code-reviews");
    expect(getPull).toHaveBeenCalledWith("token", "org-1", "pr-1");
  });

  it("explains that an unreviewed pull request has no review yet", async () => {
    getPull.mockResolvedValue(pull());
    renderWithQuery(<ReviewPage prId="pr-1" />);
    expect(await screen.findByText(/has not been reviewed/)).toBeInTheDocument();
    expect(screen.getByText(/It uses AI tokens/)).toBeInTheDocument();
    expect(screen.queryByText(/findings panel/)).not.toBeInTheDocument();
  });

  it("starts a review when a member clicks, and Re-run asks for a fresh one", async () => {
    getPull.mockResolvedValue(pull({ review: brief() }));
    const user = userEvent.setup();
    renderWithQuery(<ReviewPage prId="pr-1" />);
    await user.click(await screen.findByRole("button", { name: "Re-run" }));
    await waitFor(() => expect(start).toHaveBeenCalledWith("token", "org-1", "pr-1", true));
  });

  it("says how the review stands, never in green, and leads around the page", async () => {
    getPull.mockResolvedValue(pull({ review: brief({ risk: "low", open_findings: 1 }) }));
    renderWithQuery(<ReviewPage prId="pr-1" />);
    const standing = within(await screen.findByRole("complementary", { name: "How the review stands" }));
    expect(standing.getByText("Low risk")).not.toHaveClass("text-success");
    expect(standing.getByText("1 open finding")).toBeInTheDocument();
    const links = standing.getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(links).toEqual(["#merge-brief", "#ai-review", "#impact", "#changed-files"]);
    for (const href of links) expect(document.querySelector(href!)).not.toBeNull();
  });

  it("offers to cancel a review that runs", async () => {
    getPull.mockResolvedValue(pull({ review: brief({ status: "running" }) }));
    renderWithQuery(<ReviewPage prId="pr-1" />);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(cancel).toHaveBeenCalledWith("token", "org-1", "pr-1"));
  });

  it("is read-only for viewers", async () => {
    role = "viewer";
    getPull.mockResolvedValue(pull({ review: brief() }));
    renderWithQuery(<ReviewPage prId="pr-1" />);
    expect(await screen.findByText("findings panel (edit: false)")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Review|Re-run|Retry/ })).not.toBeInTheDocument();
  });

  it("disables the button while the review runs", async () => {
    getPull.mockResolvedValue(pull({ review: brief({ status: "running" }) }));
    renderWithQuery(<ReviewPage prId="pr-1" />);
    expect(await screen.findByRole("button", { name: "Reviewing…" })).toBeDisabled();
  });

  it("shows merged and draft states", async () => {
    getPull.mockResolvedValue(pull({ merged: true, draft: true, state: "closed" }));
    renderWithQuery(<ReviewPage prId="pr-1" />);
    expect(await screen.findByText("merged")).toBeInTheDocument();
    expect(screen.getByText("draft")).toBeInTheDocument();
    expect(screen.queryByText("closed")).not.toBeInTheDocument(); // merged wins over closed
  });

  it("says plainly when the pull request isn't in this workspace", async () => {
    getPull.mockRejectedValue(new ApiError("Pull request not found", 404));
    renderWithQuery(<ReviewPage prId="nope" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Pull request not found in this workspace.");
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("offers a retry for other errors", async () => {
    getPull.mockRejectedValueOnce(new Error("boom")).mockResolvedValue(pull());
    const user = userEvent.setup();
    renderWithQuery(<ReviewPage prId="pr-1" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load this pull request.");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Fix login redirect" })).toBeInTheDocument();
  });

  it("shows why a review failed to start", async () => {
    getPull.mockResolvedValue(pull());
    start.mockRejectedValue(new ApiError("An AI review of this pull request is already in progress", 409));
    const user = userEvent.setup();
    renderWithQuery(<ReviewPage prId="pr-1" />);
    await user.click(await screen.findByRole("button", { name: "Review" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("already in progress");
  });
});
