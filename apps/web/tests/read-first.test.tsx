import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ReadFirst, worstFinding } from "@/components/dashboard/read-first";
import type { Finding, ReviewBrief } from "@/lib/api";
import { pull, renderWithQuery, repo } from "./helpers";

const list = vi.fn();
const get = vi.fn();
const repos = vi.fn();

vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    orgApi: { ...actual.orgApi, repos: (...a: unknown[]) => repos(...a) },
    reviewApi: { ...actual.reviewApi, list: (...a: unknown[]) => list(...a), get: (...a: unknown[]) => get(...a) },
  };
});

const finding = (over: Partial<Finding> = {}): Finding => ({
  id: "f1", file: "app/pay.py", start_line: 42, end_line: 49, category: "bug", severity: "high", confidence: "high",
  title: "A retry can charge twice", explanation: "The first request may have worked.", suggestion: "", origin: "ai", status: "open", ...over,
});
const serious: ReviewBrief = {
  id: "rev", status: "ready", risk: "high", open_findings: 1, serious_findings: 1, finished_at: null, stale: false, error: null, automatic: false,
};

beforeEach(() => {
  list.mockReset().mockResolvedValue([]);
  get.mockReset().mockResolvedValue({ findings: [finding()] });
  repos.mockReset().mockResolvedValue([]);
});

describe("worstFinding", () => {
  it("picks critical before high, and only what is still open", () => {
    const high = finding({ id: "high" });
    const critical = finding({ id: "critical", severity: "critical" });
    expect(worstFinding([high, critical])).toBe(critical);
    expect(worstFinding([{ ...critical, status: "dismissed" }, high])).toBe(high);
    expect(worstFinding([finding({ severity: "medium" })])).toBeUndefined();
  });
});

describe("<ReadFirst>", () => {
  it("shows the most pressing pull request with its finding, and queues the rest with reasons", async () => {
    list.mockResolvedValue([pull({ id: "plain", title: "Add dark mode" }), pull({ id: "risky", title: "Retry payments", review: serious })]);
    repos.mockResolvedValue([repo({ ci: "failing" })]);
    renderWithQuery(<ReadFirst orgId="org-1" openPulls={2} />);
    const card = (await screen.findByRole("heading", { name: "Retry payments" })).closest("article")!;
    expect(await within(card).findByText("A retry can charge twice")).toBeInTheDocument();
    expect(within(card).getByText("app/pay.py:42-49")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "Read the findings" })).toHaveAttribute("href", "/code-reviews/risky");
    expect(get).toHaveBeenCalledWith("token", "org-1", "risky");
    const queue = screen.getAllByRole("listitem");
    expect(queue).toHaveLength(2);
    expect(queue[0]).toHaveTextContent("CI is failing on main");
    expect(queue[1]).toHaveTextContent("Add dark mode");
    expect(queue[1]).toHaveTextContent("Not reviewed yet");
  });

  it.each([
    [{ start_line: 0, end_line: 0 }, "app/pay.py"],
    [{ start_line: 7, end_line: 7 }, "app/pay.py:7"],
  ])("writes where the finding is without inventing lines (%o)", async (lines, where) => {
    list.mockResolvedValue([pull({ review: serious })]);
    get.mockResolvedValue({ findings: [finding(lines)] });
    renderWithQuery(<ReadFirst orgId="org-1" openPulls={1} />);
    expect(await screen.findByText(where)).toBeInTheDocument();
  });

  it("stands without the finding when the review can't be loaded", async () => {
    list.mockResolvedValue([pull({ review: serious })]);
    get.mockRejectedValue(new Error("boom"));
    renderWithQuery(<ReadFirst orgId="org-1" openPulls={1} />);
    expect(await screen.findByText("1 serious finding is open")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Read the findings" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("asks for no review when the first thing isn't a finding", async () => {
    list.mockResolvedValue([pull()]);
    renderWithQuery(<ReadFirst orgId="org-1" openPulls={1} />);
    expect(await screen.findByText("No review has looked at this change yet.")).toBeInTheDocument();
    expect(get).not.toHaveBeenCalled();
  });

  it("says nothing is waiting, without calling anything safe", async () => {
    renderWithQuery(<ReadFirst orgId="org-1" openPulls={0} />);
    expect(await screen.findByText("Nothing is waiting for you")).toBeInTheDocument();
    expect(screen.getByText(/That doesn’t make them safe to merge/)).toBeInTheDocument();
  });

  it("says when it looked at only some of the pull requests", async () => {
    renderWithQuery(<ReadFirst orgId="org-1" openPulls={140} />);
    expect(await screen.findByText(/Looked at the 100 most recently updated pull requests/)).toBeInTheDocument();
  });

  it("offers a retry when it can't load", async () => {
    list.mockRejectedValueOnce(new Error("boom"));
    const user = userEvent.setup();
    renderWithQuery(<ReadFirst orgId="org-1" openPulls={1} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t work out what to read first.");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Nothing is waiting for you")).toBeInTheDocument();
  });
});
