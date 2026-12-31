import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MergeBriefCard } from "@/components/code-reviews/merge-brief";
import { ApiError, type BriefFile, type Finding, type MergeBrief } from "@/lib/api";
import { renderWithQuery } from "./helpers";

const brief = vi.fn();

vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, reviewApi: { ...actual.reviewApi, brief: (...a: unknown[]) => brief(...a) } };
});

const file = (over: Partial<BriefFile> = {}): BriefFile => ({
  path: "app/auth.py", status: "modified", look_first: true, findings: 1, serious: 1, worst: "high",
  state: "known", is_test: false, total: 28, tests: 0, ...over,
});
const quiet = (path: string, over: Partial<BriefFile> = {}) =>
  file({ path, look_first: false, findings: 0, serious: 0, worst: null, total: 0, ...over });
const data = (over: Partial<MergeBrief> = {}): MergeBrief => ({
  review_status: "ready", review_stale: false, review_read_nothing: false, reviewed_commit: "c1c2c3c4d5", index_status: "ready",
  indexed_commit: "4f2a91c0aa", complete: true, findings: 1, unplaced_findings: 0, files: [file()],
  can_comment: false, comment_url: null, commented_at: null, ...over,
});

function show(d: MergeBrief) {
  brief.mockResolvedValue(d);
  renderWithQuery(<MergeBriefCard orgId="org-1" prId="pr-1" version="v1" />);
  return within(screen.getByRole("region", { name: "Merge brief" }));
}

beforeEach(() => {
  brief.mockReset();
});

describe("<MergeBriefCard>", () => {
  it("lists what to look at first with the facts behind it", async () => {
    const card = show(data({ files: [file(), file({ path: "b.py", findings: 3, worst: "critical", total: 1, tests: 2 }), quiet("c.py")] }));
    expect(await card.findByText("Look at these first")).toBeInTheDocument();
    const [a, b] = within(card.getAllByRole("list")[0]).getAllByRole("listitem");
    expect(a).toHaveTextContent("app/auth.pyHigh1 serious finding · 28 files depend on it · no indexed test reaches it");
    expect(b).toHaveTextContent("b.pyCritical3 findings (1 serious) · 1 file depends on it · 2 tests reach it");
    expect(card.getByText(/Also changed: 1 file/)).toBeInTheDocument();
    expect(card.getByText(/commit c1c2c3c: 1 open finding/)).toBeInTheDocument();
    expect(card.getByText(/last indexed at 4f2a91c/)).toBeInTheDocument();
  });

  it("leads from a file to its most serious open finding", async () => {
    brief.mockResolvedValue(data({ files: [file({ findings: 2 }), file({ path: "b.py" })] }));
    const finding = (id: string, severity: Finding["severity"], status: Finding["status"] = "open"): Finding => ({
      id, file: "app/auth.py", start_line: 1, end_line: 2, category: "bug", severity, confidence: "high", title: id, explanation: "", suggestion: "", origin: "ai", status,
    });
    const findings = [finding("gone", "critical", "dismissed"), finding("small", "low"), finding("worst", "high")];
    renderWithQuery(<MergeBriefCard orgId="org-1" prId="pr-1" version="v1" findings={findings} />);
    expect(await screen.findByRole("link", { name: "2 findings (1 serious)" })).toHaveAttribute("href", "#finding-worst");
    expect(screen.getByText(/^1 serious finding ·/)).toBeInTheDocument(); // b.py: nothing on this page to lead to
  });

  it("draws one tick for every file that depends on it, and none when that is unknown", async () => {
    brief.mockResolvedValue(data({ files: [file({ total: 3, tests: 1 }), file({ path: "new.py", state: "not_indexed", total: 0 })] }));
    const { container } = renderWithQuery(<MergeBriefCard orgId="org-1" prId="pr-1" version="v1" />);
    await screen.findByText("Look at these first");
    const reaches = container.querySelectorAll("[data-reach]");
    expect(reaches).toHaveLength(1);
    expect(reaches[0].children).toHaveLength(3);
  });

  it("never reads as a go-ahead when nothing stands out", async () => {
    const card = show(data({ findings: 0, files: [quiet("a.py")] }));
    expect(await card.findByText(/That isn’t a sign the change is safe/)).toBeInTheDocument();
  });

  it("doesn't claim checked findings when the review had nothing to read", async () => {
    const card = show(data({ review_read_nothing: true, findings: 0, files: [quiet("package-lock.json")] }));
    expect(await card.findByText(/AI review of commit c1c2c3c had no file it could read/)).toBeInTheDocument();
    expect(card.queryByText(/each checked against/)).not.toBeInTheDocument();
  });

  it("separates files whose reach is unknown", async () => {
    const card = show(data({ files: [quiet("new.py", { state: "not_indexed" }), quiet("a.py")] }));
    expect(await card.findByText(/Reach unknown: 1 file/)).toBeInTheDocument();
    expect(card.getByText(/Also changed: 1 file/)).toBeInTheDocument();
  });

  it.each([
    ["none", /No AI review yet/], ["running", /review is running/], ["failed", /last AI review failed/],
  ] as const)("says what is missing when the review is %s", async (review_status, text) => {
    const card = show(data({ review_status, findings: 0, reviewed_commit: null, indexed_commit: null }));
    expect(await card.findByText(text)).toBeInTheDocument();
    expect(card.getByText(/no finished index/)).toBeInTheDocument();
  });

  it("warns about an old review, missing files and findings without a place", async () => {
    const card = show(data({ review_stale: true, complete: false, unplaced_findings: 2 }));
    expect(await card.findByText(/changed after that review/)).toBeInTheDocument();
    expect(card.getByText(/some are missing here/)).toBeInTheDocument();
    expect(card.getByText(/2 findings are about files/)).toBeInTheDocument();
  });

  it("keeps a long list short until asked", async () => {
    const card = show(data({ files: Array.from({ length: 11 }, (_, i) => file({ path: `f${i}.py` })) }));
    expect(await card.findByText("f7.py")).toBeInTheDocument();
    expect(card.queryByText("f8.py")).not.toBeInTheDocument();
    await userEvent.setup().click(card.getByRole("button", { name: "Show 3 more" }));
    expect(card.getByText("f10.py")).toBeInTheDocument();
  });

  it("shows why it failed", async () => {
    brief.mockRejectedValue(new ApiError("The GitHub installation is suspended.", 409));
    renderWithQuery(<MergeBriefCard orgId="org-1" prId="pr-1" version="v1" />);
    expect(await screen.findByText(/installation is suspended/)).toBeInTheDocument();
  });
});
