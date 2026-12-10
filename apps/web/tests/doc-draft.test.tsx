import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DocDraftView } from "@/components/repositories/doc-draft";
import { RepoFiles } from "@/components/repositories/repo-files";
import { ApiError, type DocDraft, type RepoFile, type RepoTree, type TestDraft } from "@/lib/api";
import { canDraftDocs, docsMarkdown } from "@/lib/doc-draft";
import { ORG, renderWithQuery, repo } from "./helpers";

const tree = vi.fn();
const fileGet = vi.fn();
const docsPost = vi.fn();
const testsPost = vi.fn();
let search = "";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(search) }));
vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    repoApi: { ...actual.repoApi, tree: (...a: unknown[]) => tree(...a), file: (...a: unknown[]) => fileGet(...a) },
    docDraftApi: { draft: (...a: unknown[]) => docsPost(...a) },
    testDraftApi: { draft: (...a: unknown[]) => testsPost(...a) },
  };
});

const r = repo();

const entryOf = (over: Partial<DocDraft["entries"][number]> = {}): DocDraft["entries"][number] => ({
  name: "login", kind: "function", line: 1, summary: "Logs the user in [1].",
  comment: '"""Log the user in. <b>bold</b>"""', comment_ok: true, comment_note: null, ...over,
});

const docsOf = (over: Partial<DocDraft> = {}): DocDraft => ({
  repository_id: r.id, repository: r.full_name, path: "app/auth.py", ref: "main", language: "python",
  overview: "Sign-in helpers [1].", entries: [entryOf()], withheld_comment_lines: 0, source_withheld_lines: 0,
  source_truncated: false, confidence: "high",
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
  search = "tab=files&path=app%2Fauth.py";
  tree.mockReset().mockResolvedValue(treeOf());
  fileGet.mockReset().mockResolvedValue(fileOf());
  docsPost.mockReset().mockResolvedValue(docsOf());
  testsPost.mockReset().mockResolvedValue({} as TestDraft);
});

describe("Draft docs in the file viewer", () => {
  it("drafts docs for a source file and shows comments as text, with in-page line links", async () => {
    renderWithQuery(<RepoFiles orgId={ORG.id} repo={r} canBrowse />);
    await userEvent.click(await screen.findByRole("button", { name: "Draft docs" }));

    expect(docsPost).toHaveBeenCalledWith("token", ORG.id, r.id, "app/auth.py");
    const article = await screen.findByRole("article", { name: "Draft docs for app/auth.py" });
    expect(article).toHaveTextContent("Sign-in helpers");
    expect(article.querySelector("pre")).toHaveTextContent("<b>bold</b>"); // shown, not rendered
    expect(article.querySelector("b")).toBeNull();
    expect(screen.getByRole("link", { name: "line 1" })).toHaveAttribute("href", "#L1");
    expect(screen.getByText(/Nothing was saved or sent to GitHub/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("article")).toBeNull();
  });

  it("shows one draft at a time", async () => {
    renderWithQuery(<RepoFiles orgId={ORG.id} repo={r} canBrowse />);
    await userEvent.click(await screen.findByRole("button", { name: "Draft docs" }));
    await screen.findByRole("article", { name: "Draft docs for app/auth.py" });
    testsPost.mockReturnValue(new Promise(() => {})); // still drafting tests
    await userEvent.click(screen.getByRole("button", { name: "Draft tests" }));
    expect(screen.queryByRole("article", { name: "Draft docs for app/auth.py" })).toBeNull();
    expect(screen.getByRole("button", { name: "Draft docs" })).toBeDisabled();
  });

  it("shows why a draft failed", async () => {
    docsPost.mockRejectedValue(new ApiError("Too many documentation drafts.", 429));
    renderWithQuery(<RepoFiles orgId={ORG.id} repo={r} canBrowse />);
    await userEvent.click(await screen.findByRole("button", { name: "Draft docs" }));
    expect(await screen.findByText("Too many documentation drafts.")).toBeInTheDocument();
  });

  it("offers docs for test files but not for Markdown", async () => {
    fileGet.mockResolvedValue(fileOf({ path: "tests/test_auth.py" }));
    search = "tab=files&path=tests%2Ftest_auth.py";
    const { unmount } = renderWithQuery(<RepoFiles orgId={ORG.id} repo={r} canBrowse />);
    expect(await screen.findByRole("button", { name: "Draft docs" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Draft tests" })).toBeNull();
    unmount();

    fileGet.mockResolvedValue(fileOf({ path: "README.md", language: "markdown" }));
    search = "tab=files&path=README.md";
    renderWithQuery(<RepoFiles orgId={ORG.id} repo={r} canBrowse />);
    expect(await screen.findByRole("link", { name: "Open on GitHub" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Draft docs" })).toBeNull();
  });
});

describe("<DocDraftView>", () => {
  it("says what to check: names not in the file and comments that hold more than a comment", () => {
    renderWithQuery(
      <DocDraftView
        draft={docsOf({
          entries: [
            entryOf(),
            entryOf({ name: "logout", line: null }),
            entryOf({ name: "Session", comment_ok: false, comment_note: "Holds more than a docstring." }),
          ],
          source_truncated: true,
          withheld_comment_lines: 1,
        })}
        repo={r}
        onClose={() => {}}
      />,
    );
    const check = screen.getByRole("region", { name: "Check before using" });
    expect(check).toHaveTextContent("Not found in app/auth.py: logout");
    expect(check).toHaveTextContent("One comment isn’t only a comment");
    expect(screen.getByText("not in the file")).toBeInTheDocument();
    expect(screen.getByText("Check this: Holds more than a docstring.")).toBeInTheDocument();
    expect(screen.getByText(/only its start was sent/)).toBeInTheDocument();
    expect(screen.getByText(/1 line of the draft looked like a credential/)).toBeInTheDocument();
  });

  it("says so when nothing needed documenting, with no warning box", () => {
    renderWithQuery(<DocDraftView draft={docsOf({ entries: [] })} repo={r} onClose={() => {}} />);
    expect(screen.getByText(/Nothing in this file needed a doc comment/)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Check before using" })).toBeNull();
  });
});

describe("doc-draft helpers", () => {
  it("offers drafts for code only", () => {
    expect(canDraftDocs("python")).toBe(true);
    expect(canDraftDocs("typescript")).toBe(true);
    expect(canDraftDocs("markdown")).toBe(false);
    expect(canDraftDocs(null)).toBe(false);
  });

  it("writes Markdown with citations as paths and fences the comments can't close", () => {
    const md = docsMarkdown(docsOf({ entries: [entryOf({ comment: "// see ```x```" })] }));
    expect(md).toContain("Sign-in helpers (app/auth.py:1-2).");
    expect(md).toContain("### `login` (line 1)");
    expect(md).toContain("````\n// see ```x```\n````");
  });
});
