import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ExampleReview } from "@/components/example/example-review";
import { EXAMPLE, WRONG_FILE } from "@/lib/example-review";
import { reviewToMarkdown } from "@/lib/review-markdown";
import { reviewScore } from "@/lib/site";

const fetched = vi.fn();
const token = vi.fn();
vi.mock("@/lib/supabase/token", () => ({ accessToken: () => token() }));

beforeEach(() => {
  fetched.mockReset().mockRejectedValue(new Error("offline"));
  token.mockReset().mockRejectedValue(new Error("signed out"));
  vi.stubGlobal("fetch", fetched);
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("<ExampleReview>", () => {
  it("is complete in the HTML the server sends", () => {
    const html = renderToString(<ExampleReview />);
    expect(html).toContain("Look at these first");
    expect(html).toContain("The expiry check is the wrong way round");
    expect(html).toContain("One of these findings is wrong");
  });

  it("shows the reading order with its reasons", () => {
    render(<ExampleReview />);
    const steps = within(within(screen.getByRole("region", { name: "Merge brief" })).getAllByRole("list")[0]).getAllByRole("listitem");
    expect(steps.map((s) => s.textContent)).toEqual([
      expect.stringMatching(/session\.ts.*1 serious finding.*4 files depend on it.*no indexed test reaches it/),
      expect.stringMatching(/cookies\.ts.*1 finding.*3 files depend on it.*1 test reaches it/),
      expect.stringMatching(/login\.ts.*1 finding/),
      expect.stringMatching(/time\.ts.*14 files depend on it.*3 tests reach it/),
    ]);
  });

  it("needs no server and no account, also when someone comes back to it much later", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<ExampleReview />);
    await act(() => vi.advanceTimersByTimeAsync(3 * 60 * 60_000));
    window.dispatchEvent(new Event("focus"));
    await user.click(screen.getByRole("button", { name: "Show impact" }));
    expect(screen.getByText(/4 changed files can affect 11 other files/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show changed files" }));
    expect(screen.getByRole("heading", { name: /^Changed files\s*5 files/ })).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(fetched).not.toHaveBeenCalled();
    expect(token).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("offers nothing that can't work here: no links to GitHub, no dismissing, no posting", async () => {
    render(<ExampleReview />);
    await userEvent.click(screen.getByRole("button", { name: "Show changed files" }));
    const links = screen.getAllByRole("link").map((l) => l.getAttribute("href")!);
    expect(links.filter((href) => !href.startsWith("#") && !href.endsWith("/REVIEW_SCORE.md"))).toEqual([]);
    expect(screen.queryByRole("button", { name: /Dismiss|Post/ })).not.toBeInTheDocument();
    expect(reviewToMarkdown(EXAMPLE.row, EXAMPLE.review)).toContain("`src/auth/session.ts:6` · bug");
  });

  it("lets people find the finding that is wrong", async () => {
    const user = userEvent.setup();
    render(<ExampleReview />);
    const quiz = screen.getByRole("region", { name: /One of these findings is wrong/ });
    const real = within(quiz).getByRole("button", { name: /^The expiry check is the wrong way round/ });
    await user.click(real);
    expect(real).toHaveAttribute("aria-pressed", "true");
    expect(within(quiz).getByRole("status")).toHaveTextContent("Not this one. That one is a real bug.");
    await user.click(within(quiz).getByRole("button", { name: /^startSession can be called without a user/ }));
    expect(within(quiz).getByRole("status")).toHaveTextContent("Right. Two lines higher");
    expect(within(quiz).getByRole("status")).toHaveTextContent(`${reviewScore.falseAlarms} changes without a bug got a finding anyway`);
  });

  it("shows the code under the finding, with the line that proves it wrong, and keeps the question in place", async () => {
    const user = userEvent.setup();
    render(<ExampleReview />);
    const code = screen.getByRole("button", { name: "The code of “startSession can be called without a user”" });
    await user.click(code);
    expect(code).toHaveAttribute("aria-expanded", "true");
    const lines = screen.getByRole("table", { name: /startSession/ });
    expect(lines).toHaveTextContent("if (!user) return failed");
    expect(lines).toHaveTextContent("startSession(user)");
    await user.click(screen.getByRole("button", { name: "The code of “The expiry check is the wrong way round”" }));
    expect(screen.getByRole("table", { name: /expiry check/ })).toHaveTextContent("− if (session.expires < Date.now())");
    expect(screen.queryByRole("table", { name: /startSession/ })).not.toBeInTheDocument();
  });

  it("leads from a finding to its place in the whole change", async () => {
    render(<ExampleReview />);
    await userEvent.click(screen.getAllByRole("button", { name: "See it in the diff" })[0]);
    await waitFor(() => expect(document.querySelectorAll("[id^=diff-]")).toHaveLength(3));
  });

  it("has an answer for every finding, and exactly one that is wrong", () => {
    expect(EXAMPLE.review.findings.filter((f) => f.file === WRONG_FILE)).toHaveLength(1);
    const file = EXAMPLE.files.files.find((f) => f.path === WRONG_FILE)!;
    const lines = file.hunks.flatMap((h) => h.lines);
    const finding = EXAMPLE.review.findings.find((f) => f.file === WRONG_FILE)!;
    expect(lines.find((l) => l.new_no === finding.start_line - 2)?.text).toContain("if (!user) return failed");
    expect(lines.find((l) => l.new_no === finding.start_line)?.text).toContain("startSession(user)");
  });
});
