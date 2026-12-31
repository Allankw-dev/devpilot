import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ChangedFiles } from "@/components/code-reviews/changed-files";
import { ApiError, type ChangedFile, type Finding, type PullRequestFiles } from "@/lib/api";
import { openFindingsFor, placeFindings } from "@/lib/diff-findings";
import { path, renderWithQuery } from "./helpers";

const files = vi.fn();

vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, reviewApi: { ...actual.reviewApi, files: (...a: unknown[]) => files(...a) } };
});

const file = (over: Partial<ChangedFile> = {}): ChangedFile => ({
  path: "app/auth.py", status: "modified", previous_path: null, additions: 2, deletions: 1,
  patch_available: true, truncated: false, omitted: false,
  hunks: [{
    header: "@@ -10,3 +10,4 @@",
    lines: [
      { kind: "ctx", old_no: 10, new_no: 10, text: "check(user)" },
      { kind: "del", old_no: 11, new_no: null, text: "return ok" },
      { kind: "add", old_no: null, new_no: 11, text: "<b>if retry:</b>" },
      { kind: "add", old_no: null, new_no: 12, text: "    again()" },
      { kind: "ctx", old_no: 12, new_no: 13, text: "log()" },
    ],
  }],
  ...over,
});

const finding = (over: Partial<Finding> = {}): Finding => ({
  id: "f1", file: "app/auth.py", start_line: 11, end_line: 12, category: "bug", severity: "high",
  confidence: "high", title: "Retries forever", explanation: "", suggestion: "", origin: "ai", status: "open",
  ...over,
});

const result = (over: Partial<PullRequestFiles> = {}): PullRequestFiles => ({
  files: [file(), file({ path: "logo.png", status: "added", patch_available: false, hunks: [] })],
  complete: true, withheld_lines: 0, files_url: "https://github.com/acme/web/pull/7/files", ...over,
});

beforeEach(() => {
  files.mockReset().mockResolvedValue(result());
});

describe("<ChangedFiles>", () => {
  it("only reads GitHub when asked, then lists the files with their diffs", async () => {
    const user = userEvent.setup();
    renderWithQuery(<ChangedFiles orgId="org-1" prId="pr-1" findings={[]} stale={false} />);
    expect(files).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Show changed files" }));
    expect(files).toHaveBeenCalledWith("token", "org-1", "pr-1");
    expect(await screen.findByText(path("app/auth.py"))).toBeInTheDocument();
    expect(screen.getByText(/2 files/)).toBeInTheDocument();
    expect(screen.getByText("+4 −2")).toBeInTheDocument(); // totals across files
    expect(screen.getByText("@@ -10,3 +10,4 @@")).toBeInTheDocument();
    expect(screen.getByText("<b>if retry:</b>")).toBeInTheDocument(); // text, never markup
    expect(document.querySelector("b")).toBeNull();
    expect(screen.getByText(/No diff to show: the file is binary or too large/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open on GitHub" })).toHaveAttribute(
      "href", "https://github.com/acme/web/pull/7/files",
    );
  });

  it("tells a screen reader each line's number and whether it was added or removed", async () => {
    const user = userEvent.setup();
    renderWithQuery(<ChangedFiles orgId="org-1" prId="pr-1" findings={[finding()]} stale={false} />);
    await user.click(screen.getByRole("button", { name: "Show changed files" }));
    const row = (text: string) => screen.getByText(text).closest("tr")!;
    await screen.findByText("return ok");
    expect(within(row("return ok")).getByRole("cell", { name: "old line 11" })).toHaveTextContent("11");
    expect(within(row("return ok")).getByRole("cell", { name: "removed" })).toHaveTextContent("−");
    expect(within(row("<b>if retry:</b>")).getByRole("cell", { name: "new line 11" })).toBeInTheDocument();
    expect(within(row("<b>if retry:</b>")).getByRole("cell", { name: "added" })).toHaveTextContent("+");
    expect(within(row("check(user)")).queryByRole("cell", { name: /added|removed/ })).toBeNull();
  });

  it("marks findings on their lines and opens files that have them", async () => {
    const user = userEvent.setup();
    renderWithQuery(
      <ChangedFiles orgId="org-1" prId="pr-1" findings={[finding(), finding({ id: "f2", start_line: 0, end_line: 0, title: "Whole file" })]} stale />,
    );
    await user.click(screen.getByRole("button", { name: "Show changed files" }));
    const summary = (await screen.findByText(path("app/auth.py"))).closest("summary")!;
    expect(within(summary).getByText("2 findings")).toBeInTheDocument();
    expect(summary.closest("details")).toHaveAttribute("open");
    expect(screen.getByText("Retries forever")).toBeInTheDocument();
    expect(screen.getByText("lines 11-12")).toBeInTheDocument();
    expect(screen.getByText("whole file")).toBeInTheDocument();
    expect(screen.getByText(/changed after the review/)).toBeInTheDocument();
  });

  it("opens at the finding someone asked to see, and says when its file isn't listed", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const lookAt = { finding: finding() };
    const { unmount } = renderWithQuery(<ChangedFiles orgId="org-1" prId="pr-1" findings={[finding()]} stale={false} lookAt={lookAt} />);
    const note = (await screen.findByText("Retries forever")).closest("li")!;
    expect(files).toHaveBeenCalledOnce();
    expect(scroll.mock.instances.at(-1)).toBe(note);
    expect(window.location.hash).toBe("#diff-f1");
    expect(screen.getByRole("link", { name: "Retries forever" })).toHaveAttribute("href", "#finding-f1");
    unmount();

    renderWithQuery(<ChangedFiles orgId="org-1" prId="pr-1" findings={[]} stale={false} lookAt={{ finding: finding({ file: "gone.py" }) }} />);
    expect(await screen.findByText(/isn’t among the changes listed here/)).toBeInTheDocument();
  });

  it("says when lines were hidden or the list is incomplete, and shows errors", async () => {
    files.mockResolvedValueOnce(result({ withheld_lines: 2, complete: false }));
    const user = userEvent.setup();
    const { unmount } = renderWithQuery(<ChangedFiles orgId="org-1" prId="pr-1" findings={[]} stale={false} />);
    await user.click(screen.getByRole("button", { name: "Show changed files" }));
    expect(await screen.findByText(/2 lines look like a credential and are hidden/)).toBeInTheDocument();
    expect(screen.getByText(/more files than are listed here/)).toBeInTheDocument();
    unmount();

    files.mockRejectedValueOnce(new ApiError("GitHub is rate limiting us. Try again later.", 429));
    renderWithQuery(<ChangedFiles orgId="org-1" prId="pr-1" findings={[]} stale={false} />);
    await user.click(screen.getByRole("button", { name: "Show changed files" }));
    expect(await screen.findByText(/rate limiting us/)).toBeInTheDocument();
  });
});

describe("placeFindings", () => {
  it("puts each open finding after the last shown line of its range, or elsewhere", () => {
    const placed = placeFindings(file(), [
      finding(),
      finding({ id: "far", start_line: 90, end_line: 95 }),
      finding({ id: "gone", status: "dismissed" }),
      finding({ id: "other", file: "other.py" }),
    ]);
    expect([...placed.covering.keys()]).toEqual([11, 12]);
    expect(placed.after.get(12)?.map((f) => f.id)).toEqual(["f1"]);
    expect(placed.elsewhere.map((f) => f.id)).toEqual(["far"]);
    expect(openFindingsFor("app/auth.py", [finding(), finding({ id: "x", status: "dismissed" })])).toBe(1);
  });
});
