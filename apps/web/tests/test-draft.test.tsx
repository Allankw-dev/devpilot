import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RepoFiles } from "@/components/repositories/repo-files";
import { TestDraftView } from "@/components/repositories/test-draft";
import { ApiError, type RepoFile, type RepoTree, type TestDraft } from "@/lib/api";
import { canDraftTests, draftMarkdown, isTestPath } from "@/lib/test-draft";
import { ORG, renderWithQuery, repo } from "./helpers";

const tree = vi.fn();
const fileGet = vi.fn();
const draftPost = vi.fn();
let search = "";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(search) }));
vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    repoApi: { ...actual.repoApi, tree: (...a: unknown[]) => tree(...a), file: (...a: unknown[]) => fileGet(...a) },
    testDraftApi: { draft: (...a: unknown[]) => draftPost(...a) },
  };
});

const r = repo();
const CODE = "from app.auth import login\n\ndef test_login():\n    assert login('a') == '<b>a</b>'";

const draftOf = (over: Partial<TestDraft> = {}): TestDraft => ({
  repository_id: r.id, repository: r.full_name, path: "app/auth.py", ref: "main", framework: "pytest",
  test_path: "tests/test_auth.py", test_path_note: null, test_path_exists: false, code: CODE,
  code_truncated: false, withheld_code_lines: 0, source_withheld_lines: 0, source_truncated: false,
  syntax: "ok", syntax_error: null, targets: [{ name: "login", found: true }],
  cases: [{ name: "test_login", checks: "Login returns the user [1]." }], assumptions: [], warnings: [],
  confidence: "high",
  citations: [{
    n: 1, repository_id: r.id, repository: r.full_name, path: "app/auth.py", start_line: 1, end_line: 2,
    symbol: null, score: 1, commit_sha: null,
  }],
  sources_considered: 1, model: "fake-model", input_tokens: 10, output_tokens: 5, ...over,
});

const fileOf = (over: Partial<RepoFile> = {}): RepoFile => ({
  path: "app/auth.py", ref: "main", size: 60, language: "python", content: "def login(user):\n    return user",
  not_shown: null, withheld_lines: 0, truncated: false, lines: 2,
  html_url: "https://github.com/acme/web/blob/main/app/auth.py", ...over,
});
const treeOf = (): RepoTree => ({
  ref: "main", default_branch: "main", truncated: false,
  entries: ["app/auth.py", "README.md", "tests/test_auth.py"].map((path) => ({ path, type: "file", size: 10, secret: false })),
});

beforeEach(() => {
  search = "";
  tree.mockReset().mockResolvedValue(treeOf());
  fileGet.mockReset().mockResolvedValue(fileOf());
  draftPost.mockReset().mockResolvedValue(draftOf());
});

describe("Draft tests in the file viewer", () => {
  it("drafts tests for a source file and shows the code as text", async () => {
    search = "tab=files&path=app%2Fauth.py";
    renderWithQuery(<RepoFiles orgId={ORG.id} repo={r} canBrowse />);
    await userEvent.click(await screen.findByRole("button", { name: "Draft tests" }));

    expect(draftPost).toHaveBeenCalledWith("token", ORG.id, r.id, "app/auth.py");
    const article = await screen.findByRole("article", { name: "Draft tests for app/auth.py" });
    expect(article).toHaveTextContent("tests/test_auth.py");
    expect(article.querySelector("pre")).toHaveTextContent("<b>a</b>"); // markup shown, not rendered
    expect(article.querySelector("b")).toBeNull();
    expect(screen.getByText(/Nothing was run, saved or sent to GitHub/)).toBeInTheDocument();
    // The file under test was read live, so its citation links to the default branch.
    expect(screen.getByRole("link", { name: "app/auth.py:1-2" })).toHaveAttribute(
      "href",
      `${r.html_url}/blob/${r.default_branch}/app/auth.py#L1-L2`,
    );

    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("article")).toBeNull();
  });

  it("shows why a draft failed, with a retry", async () => {
    search = "tab=files&path=app%2Fauth.py";
    draftPost.mockRejectedValue(new ApiError("Too many test drafts. Wait a minute.", 429));
    renderWithQuery(<RepoFiles orgId={ORG.id} repo={r} canBrowse />);
    await userEvent.click(await screen.findByRole("button", { name: "Draft tests" }));
    expect(await screen.findByText("Too many test drafts. Wait a minute.")).toBeInTheDocument();
  });

  it.each([
    ["README.md", "markdown"],
    ["tests/test_auth.py", "python"],
  ])("offers no button for %s", async (path, language) => {
    search = `tab=files&path=${encodeURIComponent(path)}`;
    fileGet.mockResolvedValue(fileOf({ path, language }));
    renderWithQuery(<RepoFiles orgId={ORG.id} repo={r} canBrowse />);
    expect(await screen.findByRole("link", { name: "Open on GitHub" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Draft tests" })).toBeNull();
  });
});

describe("<TestDraftView>", () => {
  it("lists what to check before running: warnings, parse errors and names not in the file", () => {
    renderWithQuery(
      <TestDraftView
        draft={draftOf({
          warnings: ["Deletes files or folders"],
          syntax: "error",
          syntax_error: "line 3: invalid syntax",
          targets: [{ name: "login", found: true }, { name: "logout", found: false }],
          test_path: null,
          test_path_note: "The draft suggested replacing the file under test, so no location is shown.",
          source_withheld_lines: 2,
          source_truncated: true,
        })}
        repo={r}
        onClose={() => {}}
      />,
    );
    const check = screen.getByRole("region", { name: "Check before running" });
    expect(check).toHaveTextContent("Deletes files or folders");
    expect(check).toHaveTextContent("line 3: invalid syntax");
    expect(check).toHaveTextContent("logout");
    expect(check).not.toHaveTextContent("login,");
    expect(screen.getByText("No location suggested")).toBeInTheDocument();
    expect(screen.getByText(/replacing the file under test/)).toBeInTheDocument();
    expect(screen.getByText(/2 lines of the file looked like a credential/)).toBeInTheDocument();
    expect(screen.getByText(/only its start was sent/)).toBeInTheDocument();
  });

  it("has no warning box for a clean draft", () => {
    renderWithQuery(<TestDraftView draft={draftOf()} repo={r} onClose={() => {}} />);
    expect(screen.queryByRole("region", { name: "Check before running" })).toBeNull();
  });
});

describe("test-draft helpers", () => {
  it("recognises test files like the API does", () => {
    for (const p of ["tests/a.py", "app/test_a.py", "a_test.go", "a.test.ts", "a.spec.mjs", "src/__tests__/a.js", "FooTest.java"])
      expect(isTestPath(p)).toBe(true);
    for (const p of ["app/testing.py", "app/contest.py", "latest/a.py"]) expect(isTestPath(p)).toBe(false);
  });

  it("offers drafts for code only", () => {
    expect(canDraftTests("app/a.py", "python")).toBe(true);
    expect(canDraftTests("web/a.tsx", "typescript")).toBe(true);
    expect(canDraftTests("README.md", "markdown")).toBe(false);
    expect(canDraftTests("a.json", "json")).toBe(false);
    expect(canDraftTests("Makefile", null)).toBe(false);
    expect(canDraftTests("web/a.test.tsx", "typescript")).toBe(false);
  });

  it("writes Markdown with citations as paths and a fence the code can't close", () => {
    const md = draftMarkdown(draftOf({ code: "x = '```'" }));
    expect(md).toContain("- `test_login`: Login returns the user (app/auth.py:1-2).");
    expect(md).toContain("````\nx = '```'\n````");
    expect(md).toContain("Not run.");
  });
});
