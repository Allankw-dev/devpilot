import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RepoDependencies } from "@/components/repositories/repo-dependencies";
import { ApiError, type GraphFile, type GraphSummary } from "@/lib/api";
import { ORG, renderWithQuery, repo } from "./helpers";

const summary = vi.fn();
const fileGet = vi.fn();
const push = vi.fn();
let search = "";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(search),
  useRouter: () => ({ push }),
}));
vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    graphApi: { summary: (...a: unknown[]) => summary(...a), file: (...a: unknown[]) => fileGet(...a) },
  };
});

const SHA = "abcdef1234567890abcdef1234567890abcdef12";

function graph(over: Partial<GraphSummary> = {}): GraphSummary {
  return {
    index_status: "ready",
    commit_sha: SHA,
    indexed_files: 40,
    analyzed_files: 31,
    languages: ["javascript", "python", "typescript"],
    internal_links: 55,
    unresolved_links: 0,
    hotspots: [
      { path: "app/util.py", imported_by: 9 },
      { path: "web/lib/api.ts", imported_by: 1 },
    ],
    external: [{ name: "fastapi", files: 12 }],
    cycle_count: 0,
    cycles: [],
    ...over,
  };
}

function file(over: Partial<GraphFile> = {}): GraphFile {
  return {
    path: "app/util.py",
    language: "python",
    analyzed: true,
    commit_sha: SHA,
    imports: [
      { spec: "os", line: 1, kind: "external", path: null },
      { spec: "app.db.models", line: 3, kind: "internal", path: "app/db/models.py" },
      { spec: "..gone", line: 4, kind: "unresolved", path: null },
    ],
    imported_by: [{ path: "app/main.py", line: 2 }],
    impact: { direct: 1, total: 2, files: [{ path: "app/main.py", depth: 1 }, { path: "app/cli.py", depth: 2 }], truncated: false },
    ...over,
  };
}

const R = () => repo({ id: "repo-1", index: { ...repo().index, status: "ready", indexed_at: "2026-12-08T00:00:00Z" } });

beforeEach(() => {
  search = "";
  push.mockReset();
  summary.mockReset().mockResolvedValue(graph());
  fileGet.mockReset().mockResolvedValue(file());
});

describe("<RepoDependencies> summary", () => {
  it("asks the right repository for its graph", async () => {
    renderWithQuery(<RepoDependencies orgId={ORG.id} repo={R()} />);
    await screen.findByText("Most depended-on files");
    expect(summary).toHaveBeenCalledWith("token", "org-1", "repo-1");
  });

  it("states what it was read from and what it cannot see", async () => {
    renderWithQuery(<RepoDependencies orgId={ORG.id} repo={R()} />);
    const note = await screen.findByText(/Read from the import statements/);
    expect(note).toHaveTextContent("javascript, python, typescript");
    expect(note).toHaveTextContent("abcdef1");
    expect(note).toHaveTextContent("Other languages, imports built at run time");
  });

  it("shows the key figures, the most depended-on files as links, and outside packages", async () => {
    renderWithQuery(<RepoDependencies orgId={ORG.id} repo={R()} />);
    const facts = within(await screen.findByLabelText("Dependency graph facts"));
    expect(facts.getByText("Files in the map").nextSibling).toHaveTextContent("40");
    expect(facts.getByText("Files whose imports are read").nextSibling).toHaveTextContent("31");
    expect(facts.getByText("File-to-file imports").nextSibling).toHaveTextContent("55");
    expect(facts.getByText("Circular imports").nextSibling).toHaveTextContent("0");
    expect(screen.getByRole("link", { name: "app/util.py" })).toHaveAttribute(
      "href",
      "/repositories/repo-1?tab=dependencies&file=app%2Futil.py",
    );
    expect(screen.getByText("imported by 9 files")).toBeInTheDocument();
    expect(screen.getByText("imported by 1 file")).toBeInTheDocument();
    expect(screen.getByText("fastapi")).toBeInTheDocument();
    expect(screen.getByText("None found.")).toBeInTheDocument();
  });

  it("lists circular imports with links to each file and says when it shows only some", async () => {
    summary.mockResolvedValue(
      graph({
        cycle_count: 12,
        cycles: [
          { files: ["app/a.py", "app/b.py"], size: 2, truncated: false },
          { files: ["app/x.py", "app/y.py"], size: 40, truncated: true },
        ],
      }),
    );
    renderWithQuery(<RepoDependencies orgId={ORG.id} repo={R()} />);
    expect(await screen.findByRole("link", { name: "app/a.py" })).toHaveAttribute("href", expect.stringContaining("file=app%2Fa.py"));
    expect(screen.getByText("40 files")).toBeInTheDocument();
    expect(screen.getByText("Showing the first 2.")).toBeInTheDocument();
    expect(screen.getByText("Showing the 2 largest of 12 cycles.")).toBeInTheDocument();
  });

  it("mentions imports that match no indexed file", async () => {
    summary.mockResolvedValue(graph({ unresolved_links: 3 }));
    renderWithQuery(<RepoDependencies orgId={ORG.id} repo={R()} />);
    expect(await screen.findByText(/3 imports look like a path inside the repository/)).toBeInTheDocument();
  });

  it.each([
    ["none", /not been indexed/],
    ["queued", /in progress/],
  ] as const)("shows a plain note, not an empty graph, when the index is %s", async (status, text) => {
    summary.mockResolvedValue(graph({ index_status: status, indexed_files: 0, analyzed_files: 0 }));
    renderWithQuery(<RepoDependencies orgId={ORG.id} repo={R()} />);
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByText("Most depended-on files")).not.toBeInTheDocument();
  });

  it("says so and offers a retry when the graph can't be loaded", async () => {
    summary.mockRejectedValueOnce(new ApiError("boom", 500));
    renderWithQuery(<RepoDependencies orgId={ORG.id} repo={R()} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load the dependency graph.");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Most depended-on files")).toBeInTheDocument();
  });
});

describe("<RepoDependencies> one file", () => {
  beforeEach(() => {
    search = "file=app%2Futil.py";
  });

  it("shows imports, who imports it and what could be affected, with honest wording", async () => {
    renderWithQuery(<RepoDependencies orgId={ORG.id} repo={R()} />);
    expect(await screen.findByRole("heading", { name: "app/util.py" })).toBeInTheDocument();
    expect(fileGet).toHaveBeenCalledWith("token", "org-1", "repo-1", "app/util.py");
    expect(screen.getByText("1 file imports this one directly, and 1 file more through other files.")).toBeInTheDocument();
    expect(screen.getByText("2 steps away")).toBeInTheDocument();
    expect(screen.getByText(/not a guarantee/)).toBeInTheDocument();
    // the overview lists are replaced by the file's detail
    expect(screen.queryByText("Most depended-on files")).not.toBeInTheDocument();
  });

  it("links internal imports to their file view and tags external and missing ones", async () => {
    renderWithQuery(<RepoDependencies orgId={ORG.id} repo={R()} />);
    await screen.findByRole("heading", { name: "app/util.py" });
    const imports = within(screen.getByRole("region", { name: "Imports" })); // the map above links them too
    expect(imports.getByRole("link", { name: "app/db/models.py" })).toHaveAttribute(
      "href",
      "/repositories/repo-1?tab=dependencies&file=app%2Fdb%2Fmodels.py",
    );
    expect(screen.getByText("written as app.db.models")).toBeInTheDocument();
    expect(screen.getByText("package")).toBeInTheDocument();
    expect(screen.getByText("file not found")).toBeInTheDocument();
  });

  it("draws the file between what it uses and what imports it", async () => {
    renderWithQuery(<RepoDependencies orgId={ORG.id} repo={R()} />);
    const map = within(await screen.findByRole("region", { name: "Map of app/util.py" }));
    expect(map.getByRole("heading", { name: "app/util.py" })).toBeInTheDocument();
    expect(map.getByRole("link", { name: "app/db/models.py" })).toBeInTheDocument();
    expect(map.getByRole("link", { name: "app/main.py" })).toHaveAttribute("href", "/repositories/repo-1?tab=dependencies&file=app%2Fmain.py");
    expect(map.getByText("2 files")).toBeInTheDocument();
    expect(map.getByText(/1 right away, 1 through them/)).toBeInTheDocument();
    expect(map.queryByRole("link", { name: /more/ })).not.toBeInTheDocument();
  });

  it("lights the thread of the neighbour someone points at or tabs to", async () => {
    renderWithQuery(<RepoDependencies orgId={ORG.id} repo={R()} />);
    const map = await screen.findByRole("region", { name: "Map of app/util.py" });
    const lit = () => map.querySelectorAll(".map-thread.stroke-primary").length;
    expect(lit()).toBe(0);
    act(() => within(map).getByRole("link", { name: "app/main.py" }).focus());
    expect(lit()).toBe(1);
    act(() => within(map).getByRole("link", { name: "app/main.py" }).blur());
    expect(lit()).toBe(0);
  });

  it("shows the first neighbours and leads to the full list for the rest", async () => {
    fileGet.mockResolvedValue(file({ imported_by: Array.from({ length: 12 }, (_, i) => ({ path: `app/user${i}.py`, line: 1 })) }));
    renderWithQuery(<RepoDependencies orgId={ORG.id} repo={R()} />);
    const map = within(await screen.findByRole("region", { name: "Map of app/util.py" }));
    const more = map.getByRole("link", { name: /more$/ });
    expect(more).toHaveAttribute("href", "#imported-by");
    expect(document.getElementById("imported-by")).toBe(screen.getByRole("region", { name: "Imported by" }));
    expect(within(screen.getByRole("region", { name: "Imported by" })).getAllByRole("listitem")).toHaveLength(12);
  });

  it("groups what could be affected by how far away it is", async () => {
    renderWithQuery(<RepoDependencies orgId={ORG.id} repo={R()} />);
    expect((await screen.findByRole("heading", { name: "Imports it" })).closest("section")).toHaveTextContent("app/main.py");
    expect(screen.getByRole("heading", { name: "2 steps away" }).closest("section")).toHaveTextContent("app/cli.py");
  });

  it("links each line to the indexed commit on GitHub", async () => {
    renderWithQuery(<RepoDependencies orgId={ORG.id} repo={R()} />);
    await screen.findByRole("heading", { name: "app/util.py" });
    const own = screen.getAllByRole("link", { name: "line 3" })[0];
    expect(own).toHaveAttribute("href", `https://github.com/acme/web/blob/${SHA}/app/util.py#L3`);
    expect(own).toHaveAttribute("rel", "noopener noreferrer");
    const importer = screen.getByRole("link", { name: "line 2" });
    expect(importer).toHaveAttribute("href", `https://github.com/acme/web/blob/${SHA}/app/main.py#L2`);
  });

  it("says a file in an unread language is unknown, not dependency-free", async () => {
    fileGet.mockResolvedValue(
      file({ path: "README.md", language: "markdown", analyzed: false, imports: [], imported_by: [], impact: { direct: 0, total: 0, files: [], truncated: false } }),
    );
    search = "file=README.md";
    renderWithQuery(<RepoDependencies orgId={ORG.id} repo={R()} />);
    expect(await screen.findByRole("note")).toHaveTextContent("unknown, not empty");
    expect(screen.getAllByText("Not read.")).toHaveLength(2);
    expect(screen.queryByText("Nothing.")).not.toBeInTheDocument();
  });

  it("tells you when only the nearest files are listed", async () => {
    fileGet.mockResolvedValue(file({ impact: { direct: 100, total: 250, files: [{ path: "a.py", depth: 1 }], truncated: true } }));
    renderWithQuery(<RepoDependencies orgId={ORG.id} repo={R()} />);
    expect(await screen.findByText("Showing the nearest 1 of 250 files.")).toBeInTheDocument();
  });

  it("explains an unknown path instead of offering a pointless retry", async () => {
    fileGet.mockRejectedValue(new ApiError("That file is not in the index", 404));
    search = "file=nope.py";
    renderWithQuery(<RepoDependencies orgId={ORG.id} repo={R()} />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("nope.py is not in the index");
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });
});

describe("<RepoDependencies> the whole repository's map", () => {
  it("opens with the map of the file most others import", async () => {
    renderWithQuery(<RepoDependencies orgId={ORG.id} repo={R()} />);
    expect(await screen.findByRole("region", { name: "Map of app/util.py" })).toBeInTheDocument();
    expect(fileGet).toHaveBeenCalledWith("token", "org-1", "repo-1", "app/util.py");
  });

  it("stands without that map when it can't be loaded", async () => {
    fileGet.mockRejectedValue(new ApiError("Not found.", 404));
    renderWithQuery(<RepoDependencies orgId={ORG.id} repo={R()} />);
    expect(await screen.findByText("Most depended-on files")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /Map of/ })).not.toBeInTheDocument();
  });
});

describe("<RepoDependencies> file lookup", () => {
  it("goes to the file's view, tolerating a leading ./", async () => {
    renderWithQuery(<RepoDependencies orgId={ORG.id} repo={R()} />);
    await screen.findByText("Most depended-on files");
    const button = screen.getByRole("button", { name: /^Show/ });
    expect(button).toBeDisabled();
    await userEvent.type(screen.getByRole("textbox", { name: /Look up a file/ }), "./apps/api/main.py");
    expect(button).toBeEnabled();
    await userEvent.click(button);
    await waitFor(() => expect(push).toHaveBeenCalledWith("/repositories/repo-1?tab=dependencies&file=apps%2Fapi%2Fmain.py", { scroll: false }));
  });
});
