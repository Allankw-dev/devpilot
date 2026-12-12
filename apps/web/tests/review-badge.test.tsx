import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ReviewBadge } from "@/components/review-badge";
import type { ReviewBrief } from "@/lib/api";
import { pull } from "./helpers";

const brief = (over: Partial<ReviewBrief> = {}): ReviewBrief => ({
  id: "rev-1", status: "ready", risk: "low", open_findings: 2, serious_findings: 0,
  finished_at: new Date().toISOString(), stale: false, error: null, automatic: false, ...over,
});

const badge = (over: Partial<ReviewBrief>) => render(<ReviewBadge row={pull({ review: brief(over) })} />).container.textContent;

describe("<ReviewBadge>", () => {
  it("marks a review that started by itself, at every stage", () => {
    expect(badge({ status: "queued", automatic: true })).toBe("Queued (automatic)…");
    expect(badge({ status: "running", automatic: true })).toBe("Reviewing (automatic)…");
    expect(badge({ automatic: true })).toContain("· automatic");
  });

  it("doesn't mark reviews a person asked for", () => {
    expect(badge({ status: "queued" })).toBe("Queued…");
    expect(badge({ status: "running" })).toBe("Reviewing…");
    expect(badge({})).not.toContain("automatic");
  });

  it("says when a review failed or was cancelled, however it started", () => {
    expect(badge({ status: "failed", automatic: true })).toBe("Review failed");
    expect(badge({ status: "cancelled", automatic: true })).toBe("Review cancelled");
  });
});
