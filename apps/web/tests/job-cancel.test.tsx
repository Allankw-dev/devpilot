import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CiList, analysisActionLabel } from "@/components/ci-cd/ci-list";
import { CiPage } from "@/components/ci-cd/ci-page";
import { ReviewList, reviewActionLabel } from "@/components/code-reviews/review-list";
import { ReviewPage } from "@/components/code-reviews/review-page";
import { IndexCell } from "@/components/index-cell";
import { ReviewBadge } from "@/components/review-badge";
import { ApiError, type CiRunRow, type ReviewBrief } from "@/lib/api";
import { cancelErrorMessage } from "@/lib/cancel";
import { INDEX_LABEL } from "@/lib/labels";
import { ORG, pull, renderWithQuery, repo, run } from "./helpers";

const reviewList = vi.fn();
const reviewPull = vi.fn();
const reviewCancel = vi.fn();
const ciList = vi.fn();
const ciRun = vi.fn();
const ciCancel = vi.fn();
const repos = vi.fn();
let role: "owner" | "viewer" = "owner";

vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/components/shell/workspace-provider", () => ({
  useWorkspace: () => ({ me: {}, orgs: [], org: { ...ORG, role }, select: vi.fn() }),
}));
vi.mock("@/components/review-panel", () => ({ ReviewPanel: () => <div>findings panel</div> }));
vi.mock("@/components/ci-panel", () => ({ CiPanel: () => <div>analysis panel</div> }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    orgApi: { ...actual.orgApi, repos: (...a: unknown[]) => repos(...a) },
    reviewApi: {
      ...actual.reviewApi,
      list: (...a: unknown[]) => reviewList(...a),
      pull: (...a: unknown[]) => reviewPull(...a),
      cancel: (...a: unknown[]) => reviewCancel(...a),
    },
    ciApi: {
      ...actual.ciApi,
      list: (...a: unknown[]) => ciList(...a),
      run: (...a: unknown[]) => ciRun(...a),
      cancel: (...a: unknown[]) => ciCancel(...a),
    },
  };
});

const review = (over: Partial<ReviewBrief> = {}): ReviewBrief => ({
  id: "rev-1", status: "running", risk: null, open_findings: 0, serious_findings: 0,
  finished_at: null, stale: false, error: null, automatic: false, ...over,
});
const analysis = (over: Partial<NonNullable<CiRunRow["analysis"]>> = {}): NonNullable<CiRunRow["analysis"]> => ({
  id: "a1", status: "running", category: null, confidence: null,
  finished_at: null, stale: false, error: null, ...over,
});
const indexed = (status: string) =>
  repo({ index: { ...repo().index, status } as ReturnType<typeof repo>["index"] });

beforeEach(() => {
  role = "owner";
  for (const m of [reviewList, ciList, repos]) m.mockReset().mockResolvedValue([]);
  for (const m of [reviewPull, ciRun]) m.mockReset();
  for (const m of [reviewCancel, ciCancel]) m.mockReset().mockResolvedValue({});
});

describe("cancelErrorMessage", () => {
  it("stays quiet when the job had simply finished (409): the refreshed list shows the truth", () => {
    expect(cancelErrorMessage(new ApiError("There is nothing to cancel", 409))).toBeNull();
  });
  it("says what the server said for other API errors, and something plain otherwise", () => {
    expect(cancelErrorMessage(new ApiError("Not allowed", 403))).toBe("Not allowed");
    expect(cancelErrorMessage(new Error("boom"))).toBe("Could not cancel. Try again.");
  });
});

describe("labels for a cancelled job", () => {
  it("a cancelled review or analysis is started again with the plain first-time label", () => {
    expect(reviewActionLabel(pull({ review: review({ status: "cancelled" }) }))).toBe("Review");
    expect(analysisActionLabel(run({ analysis: analysis({ status: "cancelled" }) }))).toBe("Analyze");
  });
  it("the index label list knows the new status", () => {
    expect(INDEX_LABEL.cancelled).toBe("Cancelled");
  });
  it("the review badge says it was cancelled and never shows a risk", () => {
    renderWithQuery(<ReviewBadge row={pull({ review: review({ status: "cancelled" }) })} />);
    expect(screen.getByText("Review cancelled")).toBeInTheDocument();
    expect(screen.queryByText(/risk/)).not.toBeInTheDocument();
  });
});

describe("<IndexCell>", () => {
  const cell = (status: string, extra: Partial<React.ComponentProps<typeof IndexCell>> = {}) =>
    renderWithQuery(
      <IndexCell repo={indexed(status)} canIndex busy={false} onStart={vi.fn()} onCancel={vi.fn()} cancelling={false} {...extra} />,
    );

  it("shows a cancelled index (this used to crash the page) and offers to index again", () => {
    cell("cancelled");
    expect(screen.getByText("Cancelled")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Re-index" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
  });

  it("shows a status it does not know by its own name instead of crashing", () => {
    cell("paused");
    expect(screen.getByText("paused")).toBeInTheDocument();
  });

  it.each(["queued", "running"])("offers Cancel while the index is %s, and calls it on click", async (status) => {
    const onCancel = vi.fn();
    const user = userEvent.setup();
    cell(status, { onCancel });
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("does not offer Cancel when nothing is running, or to people who cannot index", () => {
    cell("ready");
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
  });

  it("hides Cancel from viewers", () => {
    cell("running", { canIndex: false });
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
  });

  it("disables Cancel while the cancel request is in flight", () => {
    cell("running", { cancelling: true });
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  });
});

describe("<ReviewList> cancelling", () => {
  it("cancels the review that is running, then refreshes the list", async () => {
    reviewList.mockResolvedValue([pull({ review: review() }), pull({ id: "pr-2", number: 8, title: "Add dark mode" })]);
    const user = userEvent.setup();
    renderWithQuery(<ReviewList orgId="org-1" canReview />);
    await screen.findByText("Add dark mode");
    expect(screen.getAllByRole("button", { name: /Cancel/ })).toHaveLength(1); // only the running one
    const callsBefore = reviewList.mock.calls.length;
    await user.click(screen.getByRole("button", { name: /Cancel/ }));
    await waitFor(() => expect(reviewCancel).toHaveBeenCalledWith("token", "org-1", "pr-1"));
    await waitFor(() => expect(reviewList.mock.calls.length).toBeGreaterThan(callsBefore));
  });

  it("does not show Cancel to viewers", async () => {
    reviewList.mockResolvedValue([pull({ review: review() })]);
    renderWithQuery(<ReviewList orgId="org-1" canReview={false} />);
    await screen.findByText("Fix login redirect");
    expect(screen.queryByRole("button", { name: /Cancel/ })).not.toBeInTheDocument();
  });

  it("shows a cancelled review as cancelled, with a way to start again", async () => {
    reviewList.mockResolvedValue([pull({ review: review({ status: "cancelled" }) })]);
    renderWithQuery(<ReviewList orgId="org-1" canReview />);
    expect(await screen.findByText("Review cancelled")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Review" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: /Cancel/ })).not.toBeInTheDocument();
  });

  it("explains a real failure to cancel", async () => {
    reviewList.mockResolvedValue([pull({ review: review() })]);
    reviewCancel.mockRejectedValue(new ApiError("The server is busy", 503));
    const user = userEvent.setup();
    renderWithQuery(<ReviewList orgId="org-1" canReview />);
    await user.click(await screen.findByRole("button", { name: /Cancel/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The server is busy");
  });

  it("says nothing when the review had just finished (409)", async () => {
    reviewList.mockResolvedValue([pull({ review: review() })]);
    reviewCancel.mockRejectedValue(new ApiError("There is nothing to cancel", 409));
    const user = userEvent.setup();
    renderWithQuery(<ReviewList orgId="org-1" canReview />);
    await user.click(await screen.findByRole("button", { name: /Cancel/ }));
    await waitFor(() => expect(reviewCancel).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("<ReviewPage> cancelling", () => {
  it("cancels the running review from the page header", async () => {
    reviewPull.mockResolvedValue(pull({ review: review() }));
    const user = userEvent.setup();
    renderWithQuery(<ReviewPage prId="pr-1" />);
    await user.click(await screen.findByRole("button", { name: /Cancel/ }));
    await waitFor(() => expect(reviewCancel).toHaveBeenCalledWith("token", "org-1", "pr-1"));
  });

  it("offers no Cancel when nothing is running, or to viewers", async () => {
    reviewPull.mockResolvedValue(pull({ review: review({ status: "ready", risk: "low" }) }));
    const { unmount } = renderWithQuery(<ReviewPage prId="pr-1" />);
    await screen.findByRole("heading", { name: "Fix login redirect" });
    expect(screen.queryByRole("button", { name: /Cancel/ })).not.toBeInTheDocument();
    unmount();

    role = "viewer";
    reviewPull.mockResolvedValue(pull({ review: review() }));
    renderWithQuery(<ReviewPage prId="pr-1" />);
    await screen.findByRole("heading", { name: "Fix login redirect" });
    expect(screen.queryByRole("button", { name: /Cancel/ })).not.toBeInTheDocument();
  });
});

describe("<CiList> cancelling", () => {
  it("cancels the analysis that is running", async () => {
    ciList.mockResolvedValue([run({ analysis: analysis() }), run({ id: "run-2", run_number: 8 })]);
    const user = userEvent.setup();
    renderWithQuery(<CiList orgId="org-1" canAnalyze />);
    await screen.findByText(/CI #8/);
    expect(screen.getAllByRole("button", { name: /Cancel/ })).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: /Cancel/ }));
    await waitFor(() => expect(ciCancel).toHaveBeenCalledWith("token", "org-1", "run-1"));
  });

  it("does not show Cancel to viewers", async () => {
    ciList.mockResolvedValue([run({ analysis: analysis() })]);
    renderWithQuery(<CiList orgId="org-1" canAnalyze={false} />);
    await screen.findByText(/CI #7/);
    expect(screen.queryByRole("button", { name: /Cancel/ })).not.toBeInTheDocument();
  });

  it("shows a cancelled analysis as cancelled, with a way to start again", async () => {
    ciList.mockResolvedValue([run({ analysis: analysis({ status: "cancelled" }) })]);
    renderWithQuery(<CiList orgId="org-1" canAnalyze />);
    const row = (await screen.findByText(/CI #7/)).closest("li") as HTMLElement;
    expect(within(row).getByText("Analysis cancelled")).toBeInTheDocument();
    expect(within(row).getByRole("button", { name: "Analyze" })).toBeEnabled();
  });
});

describe("<CiPage> cancelling", () => {
  it("cancels the running analysis from the page header", async () => {
    ciRun.mockResolvedValue(run({ analysis: analysis() }));
    const user = userEvent.setup();
    renderWithQuery(<CiPage runId="run-1" />);
    await user.click(await screen.findByRole("button", { name: /Cancel/ }));
    await waitFor(() => expect(ciCancel).toHaveBeenCalledWith("token", "org-1", "run-1"));
  });

  it("offers no Cancel to viewers", async () => {
    role = "viewer";
    ciRun.mockResolvedValue(run({ analysis: analysis() }));
    renderWithQuery(<CiPage runId="run-1" />);
    await screen.findByRole("heading", { name: "CI #7" });
    expect(screen.queryByRole("button", { name: /Cancel/ })).not.toBeInTheDocument();
  });
});
