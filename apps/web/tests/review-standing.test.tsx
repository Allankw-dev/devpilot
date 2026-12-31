import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ReviewStanding } from "@/components/code-reviews/review-standing";
import type { Finding, Review, ReviewBrief } from "@/lib/api";
import { bySeverity, findingPlace } from "@/lib/findings";
import { pull } from "./helpers";

const finding = (n: number, over: Partial<Finding> = {}): Finding => ({
  id: `f${n}`, file: "a.py", start_line: 3, end_line: 3, category: "bug", severity: "low", confidence: "high",
  title: `Finding ${n}`, explanation: "", suggestion: "", origin: "ai", status: "open", ...over,
});
const brief = (over: Partial<ReviewBrief> = {}): ReviewBrief => ({
  id: "rev-1", status: "ready", risk: "high", open_findings: 3, serious_findings: 1, finished_at: null, stale: false, error: null, automatic: false, ...over,
});
const review = (over: Partial<Review> = {}): Review => ({
  id: "rev-1", pull_request_id: "pr-1", status: "ready", risk: "high", summary: null, notes: null, head_sha: "c1c2c3c4d5", model: "m",
  files_total: 7, files_reviewed: 6, input_tokens: 0, output_tokens: 0, queued_at: null, finished_at: null, error: null, stale: false, automatic: true,
  findings: [], ...over,
});

describe("<ReviewStanding>", () => {
  it("lists the open findings, the most serious first, and what was read", () => {
    const findings = [finding(1), finding(2, { severity: "critical" }), finding(3, { status: "dismissed" })];
    render(<ReviewStanding row={pull({ review: brief() })} review={review({ findings })} />);
    expect(screen.getByText("High risk")).toBeInTheDocument();
    expect(screen.getByText("3 open findings, 1 serious")).toBeInTheDocument();
    expect(screen.getByText("6 of 7")).toBeInTheDocument();
    expect(screen.getByText("c1c2c3c")).toBeInTheDocument();
    expect(screen.getByText("automatically")).toBeInTheDocument();
    const links = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(links).toEqual(["#merge-brief", "#ai-review", "#finding-f2", "#finding-f1", "#impact", "#changed-files"]);
    expect(screen.getByRole("link", { name: /Critical:\s*Finding 2/ })).toBeInTheDocument();
  });

  it("keeps a long list short", () => {
    render(<ReviewStanding row={pull({ review: brief() })} review={review({ findings: Array.from({ length: 11 }, (_, i) => finding(i)) })} />);
    expect(screen.getAllByRole("link", { name: /Finding/ })).toHaveLength(8);
    expect(screen.getByText("and 3 more")).toBeInTheDocument();
  });

  it.each([
    [null, "Not reviewed", /No AI review has read/],
    [brief({ status: "queued", risk: null }), "Queued", /waiting to start/],
    [brief({ status: "running", risk: null }), "Reviewing", /when it is done/],
    [brief({ status: "failed", risk: null }), "Review failed", /under AI review/],
    [brief({ status: "cancelled", risk: null }), "Review cancelled", /Nothing was kept/],
    [brief({ risk: null }), "Not reviewed", /no file it could read/],
  ])("never shows a risk that nobody worked out", (state, title, text) => {
    render(<ReviewStanding row={pull({ review: state })} />);
    expect(screen.getByText(title)).toBeInTheDocument();
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByText(/risk/i)).not.toBeInTheDocument();
  });

  it("says when the change is newer than the review", () => {
    render(<ReviewStanding row={pull({ review: brief({ stale: true }) })} review={review()} />);
    expect(screen.getByText("The change is newer than this review.")).toBeInTheDocument();
  });
});

describe("findings", () => {
  it("are ordered by severity and keep the review's order between equals", () => {
    const list = [finding(1), finding(2, { severity: "high" }), finding(3), finding(4, { severity: "high" })];
    expect(bySeverity(list).map((f) => f.id)).toEqual(["f2", "f4", "f1", "f3"]);
    expect(list[0].id).toBe("f1"); // the list it was given stays as it was
  });

  it("name their place", () => {
    expect(findingPlace(finding(1))).toBe("a.py:3");
    expect(findingPlace(finding(1, { end_line: 9 }))).toBe("a.py:3-9");
    expect(findingPlace(finding(1, { start_line: 0, end_line: 0 }))).toBe("a.py");
  });
});
