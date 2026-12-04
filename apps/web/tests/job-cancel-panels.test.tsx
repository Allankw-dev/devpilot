import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CiPanel } from "@/components/ci-panel";
import { ReviewPanel } from "@/components/review-panel";
import { pull, renderWithQuery, run } from "./helpers";

const getReview = vi.fn();
const getAnalysis = vi.fn();

vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    reviewApi: { ...actual.reviewApi, get: (...a: unknown[]) => getReview(...a) },
    ciApi: { ...actual.ciApi, get: (...a: unknown[]) => getAnalysis(...a) },
  };
});

beforeEach(() => {
  getReview.mockReset();
  getAnalysis.mockReset();
});

describe("result panels for a cancelled job", () => {
  it("the review panel says the review was cancelled instead of showing an empty result", async () => {
    getReview.mockResolvedValue({ id: "rev-1", status: "cancelled", risk: null, findings: [], error: null, stale: false });
    renderWithQuery(<ReviewPanel orgId="org-1" row={pull()} canEdit />);
    expect(await screen.findByText("This review was cancelled.")).toBeInTheDocument();
    expect(screen.queryByText(/Risk:/)).not.toBeInTheDocument();
  });

  it("the CI panel says the analysis was cancelled instead of showing an empty result", async () => {
    getAnalysis.mockResolvedValue({ id: "a1", status: "cancelled", category: null, confidence: null, error: null, stale: false });
    renderWithQuery(<CiPanel orgId="org-1" run={run()} />);
    expect(await screen.findByText("This analysis was cancelled.")).toBeInTheDocument();
    expect(screen.queryByText(/confidence/)).not.toBeInTheDocument();
  });
});
