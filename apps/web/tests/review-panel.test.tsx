import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ReviewPanel } from "@/components/review-panel";
import type { Review } from "@/lib/api";
import { reviewToMarkdown } from "@/lib/review-markdown";
import { pull, renderWithQuery } from "./helpers";

const get = vi.fn();

vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, reviewApi: { ...actual.reviewApi, get: (...a: unknown[]) => get(...a) } };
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

const show = (data: Review) => {
  get.mockResolvedValue(data);
  renderWithQuery(<ReviewPanel orgId="org-1" row={pull()} canEdit />);
};

beforeEach(() => get.mockReset());

describe("<ReviewPanel>", () => {
  it("shows the risk and that nothing was found in what was read", async () => {
    show(review());
    expect(await screen.findByText("low")).toBeInTheDocument();
    expect(screen.getByText(/No problems found in the code that was reviewed/)).toBeInTheDocument();
  });

  it("never reads as approval when no file could be reviewed", async () => {
    show(unread);
    expect(await screen.findByText("Not reviewed")).toBeInTheDocument();
    expect(screen.getByText(/says nothing about whether the change is safe/)).toBeInTheDocument();
    expect(screen.queryByText(/No problems found/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Risk:/)).not.toBeInTheDocument();
  });
});

describe("a review copied as Markdown", () => {
  it("says not reviewed instead of a risk when no file could be reviewed", () => {
    expect(reviewToMarkdown(pull(), unread)).toContain("**Not reviewed** · **Findings:** 0");
    expect(reviewToMarkdown(pull(), review())).toContain("**Risk:** low");
  });
});
