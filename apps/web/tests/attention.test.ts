import { describe, expect, it } from "vitest";

import type { ReviewBrief } from "@/lib/api";
import { whatNeedsYou } from "@/lib/attention";
import { pull, repo } from "./helpers";

const review = (over: Partial<ReviewBrief> = {}): ReviewBrief => ({
  id: "rev", status: "ready", risk: "low", open_findings: 0, serious_findings: 0, finished_at: null, stale: false, error: null, automatic: false, ...over,
});
const day = (n: number) => `2026-12-${String(n).padStart(2, "0")}T10:00:00Z`;

describe("whatNeedsYou", () => {
  it("puts serious findings first, then broken branches, failed reviews, changes after a review and unreviewed work", () => {
    const pulls = [
      pull({ id: "unreviewed", updated_at: day(30) }),
      pull({ id: "changed", updated_at: day(29), review: review({ stale: true }) }),
      pull({ id: "failed", updated_at: day(28), review: review({ status: "failed" }) }),
      pull({ id: "serious", updated_at: day(1), review: review({ risk: "high", open_findings: 3, serious_findings: 2 }) }),
    ];
    const items = whatNeedsYou(pulls, [repo({ id: "broken", ci: "failing", pushed_at: day(2) })]);
    expect(items.map((item) => item.id)).toEqual(["serious", "broken", "failed", "changed", "unreviewed"]);
    expect(items[0]).toMatchObject({ reason: "2 serious findings are open", href: "/code-reviews/serious" });
    expect(items[1]).toMatchObject({ title: "CI is failing on main", href: "/ci-cd" });
  });

  it("shows the newest first among equals, and undated ones last", () => {
    const items = whatNeedsYou([pull({ id: "old", updated_at: day(1) }), pull({ id: "undated", updated_at: null }), pull({ id: "new", updated_at: day(9) })], []);
    expect(items.map((item) => item.id)).toEqual(["new", "old", "undated"]);
  });

  it("leaves out what needs nothing: a clean review, one in progress, a draft and an archived repository", () => {
    const pulls = [
      pull({ review: review() }),
      pull({ review: review({ status: "queued" }) }),
      pull({ review: review({ status: "running", serious_findings: 1 }) }),
      pull({ draft: true }),
      pull({ draft: true, review: review({ status: "failed" }) }),
    ];
    expect(whatNeedsYou(pulls, [repo({ ci: "failing", archived: true }), repo({ ci: "passing" })])).toEqual([]);
  });

  it("still counts a draft with a serious finding", () => {
    const [item] = whatNeedsYou([pull({ draft: true, review: review({ serious_findings: 1 }) })], []);
    expect(item.reason).toBe("1 serious finding is open");
  });
});
