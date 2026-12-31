import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Impact } from "@/components/code-reviews/impact";
import { ApiError, type FileImpact, type PullRequestImpact } from "@/lib/api";
import { path, renderWithQuery } from "./helpers";

const impact = vi.fn();

vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, reviewApi: { ...actual.reviewApi, impact: (...a: unknown[]) => impact(...a) } };
});

const file = (over: Partial<FileImpact> = {}): FileImpact => ({
  path: "app/auth.py", status: "modified", state: "known", is_test: false, direct: 1, total: 2, tests: 1,
  files: [{ path: "app/api.py", depth: 1 }, { path: "tests/test_api.py", depth: 2 }], truncated: false, ...over,
});
const report = (over: Partial<PullRequestImpact> = {}): PullRequestImpact => ({
  index_status: "ready", commit_sha: "4f2a91c0aa", complete: true, affected: 2, untested: 0, changed_tests: 0,
  files: [file()], ...over,
});

async function show(data: PullRequestImpact) {
  impact.mockResolvedValue(data);
  renderWithQuery(<Impact orgId="org-1" prId="pr-1" />);
  await userEvent.setup().click(screen.getByRole("button", { name: "Show impact" }));
  const card = screen.getByRole("region", { name: "Impact" });
  return within(card);
}

beforeEach(() => {
  impact.mockReset();
});

describe("<Impact>", () => {
  it("asks only when clicked, then lists what each file affects and how", async () => {
    impact.mockResolvedValue(report());
    renderWithQuery(<Impact orgId="org-1" prId="pr-1" />);
    expect(impact).not.toHaveBeenCalled();
    await userEvent.setup().click(screen.getByRole("button", { name: "Show impact" }));
    expect(impact).toHaveBeenCalledWith("token", "org-1", "pr-1");
    expect(await screen.findByText(/1 changed file can affect 2 other files/)).toBeInTheDocument();
    expect(screen.getByText(/2 files, 1 directly/)).toHaveTextContent("1 test reaches it");
    expect(screen.getByText(path("app/api.py")).closest("li")).toHaveTextContent("imports it");
    expect(screen.getByText(path("tests/test_api.py")).closest("li")).toHaveTextContent("through 1 other file");
    expect(screen.getByText("4f2a91c")).toBeInTheDocument();
  });

  it("points out changed files no test reaches", async () => {
    const card = await show(report({ untested: 1, files: [file({ tests: 0 })] }));
    expect(await card.findByText(/No indexed test reaches 1 of them/)).toBeInTheDocument();
    expect(card.getByText("no indexed test reaches it")).toBeInTheDocument();
  });

  it("calls files it can't check unknown, never unaffected", async () => {
    const none = { direct: 0, total: 0, tests: 0, files: [] };
    const card = await show(report({
      files: [file(), file({ path: "new.py", state: "not_indexed", ...none }), file({ path: "a.go", state: "unread_language", ...none })],
    }));
    expect(await card.findByText("Unknown: not in the index yet")).toBeInTheDocument();
    expect(card.getByText(/Unknown: imports aren’t read/)).toBeInTheDocument();
    expect(card.queryByText(/Nothing imports it/)).not.toBeInTheDocument();
    expect(card.getByText(/2 files couldn’t be checked/)).toBeInTheDocument();
  });

  it("doesn't ask for tests of a test or of a removed file", async () => {
    const none = { direct: 0, total: 0, tests: 0, files: [] };
    const card = await show(report({
      affected: 0, changed_tests: 1,
      files: [file({ path: "tests/test_a.py", is_test: true, ...none }), file({ path: "old.py", status: "removed", ...none })],
    }));
    expect(await card.findAllByText("Nothing imports it")).toHaveLength(2);
    expect(card.queryByText(/no indexed test/i)).not.toBeInTheDocument();
    expect(card.getByText(/also changes 1 test file/)).toBeInTheDocument();
  });

  it("says to index the repository first", async () => {
    const card = await show(report({ index_status: "none", commit_sha: null, files: [] }));
    expect(await card.findByText(/no finished index yet/)).toBeInTheDocument();
  });

  it("says when lists or the pull request were cut", async () => {
    const card = await show(report({ complete: false, files: [file({ total: 80, truncated: true })] }));
    expect(await card.findByText("Showing the nearest 2 of 80.")).toBeInTheDocument();
    expect(card.getByText(/only part of its impact/)).toBeInTheDocument();
  });

  it("shows why it failed and can try again", async () => {
    impact.mockRejectedValueOnce(new ApiError("The GitHub installation is suspended.", 409)).mockResolvedValue(report());
    const user = userEvent.setup();
    renderWithQuery(<Impact orgId="org-1" prId="pr-1" />);
    await user.click(screen.getByRole("button", { name: "Show impact" }));
    expect(await screen.findByText(/installation is suspended/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /again|retry/i }));
    expect(await screen.findByText(/can affect 2 other files/)).toBeInTheDocument();
  });
});
