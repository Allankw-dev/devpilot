import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RepoFiles } from "@/components/repositories/repo-files";
import { ApiError, type RepoFile, type RepoTree, type TreeEntry } from "@/lib/api";
import { childrenOf, crumbs, findFiles, formatSize } from "@/lib/file-tree";
import { ORG, renderWithQuery, repo } from "./helpers";

const tree = vi.fn();
const fileGet = vi.fn();
let search = "";

vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(search) }));
vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    repoApi: { ...actual.repoApi, tree: (...a: unknown[]) => tree(...a), file: (...a: unknown[]) => fileGet(...a) },
  };
});

const entry = (path: string, type: TreeEntry["type"] = "file", over: Partial<TreeEntry> = {}): TreeEntry => ({
  path, type, size: type === "file" ? 2048 : null, secret: false, ...over,
});

const ENTRIES: TreeEntry[] = [
  entry(".env", "file", { secret: true, size: 10 }),
  entry("README.md"),
  entry("app", "dir"),
  entry("app/auth.py"),
  entry("app/core", "dir"),
  entry("app/core/config.py"),
  entry("vendor", "submodule"),
];

const treeOf = (over: Partial<RepoTree> = {}): RepoTree => ({
  ref: "main", default_branch: "main", entries: ENTRIES, truncated: false, ...over,
});

const fileOf = (over: Partial<RepoFile> = {}): RepoFile => ({
  path: "app/auth.py", ref: "main", size: 60, language: "python",
  content: "def login(user):\n<script>alert(1)</script>\n[line withheld: looked like a credential]",
  not_shown: null, withheld_lines: 1, truncated: false, lines: 3,
  html_url: "https://github.com/acme/web/blob/main/app/auth.py", ...over,
});

const r = repo();
const show = (canBrowse = true) => renderWithQuery(<RepoFiles orgId={ORG.id} repo={r} canBrowse={canBrowse} />);

beforeEach(() => {
  search = "";
  tree.mockReset().mockResolvedValue(treeOf());
  fileGet.mockReset().mockResolvedValue(fileOf());
});

describe("<RepoFiles>", () => {
  it("lists the top folder, folders first, credential files marked and not linked as readable", async () => {
    show();
    expect(await screen.findByRole("link", { name: "app" })).toHaveAttribute("href", `/repositories/${r.id}?tab=files&path=app`);
    const names = screen.getAllByRole("listitem").map((li) => li.textContent);
    expect(names[0]).toContain("app");
    expect(screen.getByText("not shown")).toBeInTheDocument(); // .env
    expect(screen.getByText(/submodule/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "vendor" })).toBeNull();
    expect(screen.getByText("main")).toBeInTheDocument();
    expect(tree).toHaveBeenCalledWith("token", ORG.id, r.id);
    expect(fileGet).not.toHaveBeenCalled();
  });

  it("says how many files a folder holds, those further down included", async () => {
    show();
    const app = (await screen.findByRole("link", { name: "app" })).closest("li");
    expect(app).toHaveTextContent("2 files");
  });

  it("leads from a source file to its map, only when there is one", async () => {
    search = "tab=files&path=app%2Fauth.py";
    const { unmount } = show();
    await screen.findByRole("link", { name: "Open on GitHub" });
    expect(screen.queryByRole("link", { name: "Show its map" })).toBeNull();
    unmount();
    const mapped = repo({ index: { ...repo().index, status: "ready", mapped_at: "2026-12-13T08:01:00Z" } });
    renderWithQuery(<RepoFiles orgId={ORG.id} repo={mapped} canBrowse />);
    expect(await screen.findByRole("link", { name: "Show its map" })).toHaveAttribute("href", `/repositories/${mapped.id}?tab=dependencies&file=app%2Fauth.py`);
  });

  it("shows a folder with a way back up and a breadcrumb", async () => {
    search = "tab=files&path=app";
    show();
    expect(await screen.findByRole("link", { name: "auth.py" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "core" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: ".." })).toHaveAttribute("href", `/repositories/${r.id}?tab=files`);
    expect(screen.getByRole("navigation", { name: "File path" })).toHaveTextContent("app");
  });

  it("shows a file's lines as text, with hidden lines and a GitHub link", async () => {
    search = "tab=files&path=app%2Fauth.py";
    show();
    expect(await screen.findByText("<script>alert(1)</script>")).toBeInTheDocument();
    expect(document.querySelector("script")).toBeNull();
    expect(fileGet).toHaveBeenCalledWith("token", ORG.id, r.id, "app/auth.py");
    expect(screen.getByText(/1 line looks like a credential and is hidden/)).toBeInTheDocument();
    expect(screen.getByText("3")).toBeInTheDocument(); // line numbers
    expect(screen.getByRole("link", { name: "Open on GitHub" })).toHaveAttribute("href", fileOf().html_url);
  });

  it("explains files it won't show", async () => {
    search = "tab=files&path=.env";
    fileGet.mockResolvedValue(fileOf({ path: ".env", content: null, not_shown: "secret_file", withheld_lines: 0, lines: 0 }));
    show();
    expect(await screen.findByText(/never reads or shows it/)).toBeInTheDocument();
  });

  it("finds files by part of their path", async () => {
    const user = userEvent.setup();
    show();
    await user.type(await screen.findByLabelText("Go to file"), "config");
    expect(screen.getByRole("link", { name: "app/core/config.py" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "README.md" })).toBeNull(); // what was found takes the folder's place
  });

  it("says when a path is unknown, the list is incomplete, or GitHub fails", async () => {
    search = "tab=files&path=nope.py";
    tree.mockResolvedValue(treeOf({ truncated: true }));
    const { unmount } = show();
    expect(await screen.findByText(/No file or folder called/)).toBeInTheDocument();
    unmount();

    search = "";
    show();
    expect(await screen.findByText(/more files than GitHub lists at once/)).toBeInTheDocument();
  });

  it("shows GitHub errors, and asks viewers for member access without calling the API", async () => {
    tree.mockRejectedValueOnce(new ApiError("The GitHub installation is suspended.", 409));
    const { unmount } = show();
    expect(await screen.findByText(/installation is suspended/)).toBeInTheDocument();
    unmount();

    tree.mockClear();
    show(false);
    expect(screen.getByText("Members can browse files")).toBeInTheDocument();
    expect(tree).not.toHaveBeenCalled();
  });
});

describe("file-tree helpers", () => {
  it("splits paths, lists children and finds files", () => {
    expect(crumbs("a/b/c.py")).toEqual([
      { name: "a", path: "a" }, { name: "b", path: "a/b" }, { name: "c.py", path: "a/b/c.py" },
    ]);
    expect(childrenOf(ENTRIES, "").map((e) => e.path)).toEqual(["app", ".env", "README.md", "vendor"]);
    expect(childrenOf(ENTRIES, "app").map((e) => e.path)).toEqual(["app/core", "app/auth.py"]);
    expect(findFiles(ENTRIES, "app py").map((e) => e.path)).toEqual(["app/auth.py", "app/core/config.py"]);
    expect(findFiles(ENTRIES, "  ")).toEqual([]);
    expect([formatSize(10), formatSize(2048), formatSize(null)]).toEqual(["10 B", "2.0 KB", ""]);
  });
});
