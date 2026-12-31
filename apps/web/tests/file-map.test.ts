import { describe, expect, it } from "vitest";

import type { CommitRow, GraphFile } from "@/lib/api";
import { byDay, timeOf } from "@/lib/commit-days";
import { fileMap, rowMiddle, thread } from "@/lib/file-map";
import { fileCounts } from "@/lib/file-tree";

const internal = (path: string, line = 1) => ({ spec: path, line, kind: "internal" as const, path });
const outside = (spec: string) => ({ spec, line: 1, kind: "external" as const, path: null });
const graphFile = (over: Partial<GraphFile> = {}): GraphFile => ({
  path: "app/util.py", language: "python", analyzed: true, commit_sha: null, imports: [], imported_by: [],
  impact: { direct: 0, total: 0, files: [], truncated: false }, ...over,
});

describe("fileMap", () => {
  it("shows each neighbour once, however many lines import it", () => {
    const map = fileMap(graphFile({
      imports: [internal("app/db.py", 1), internal("app/db.py", 9)],
      imported_by: [{ path: "app/main.py", line: 2 }, { path: "app/main.py", line: 5 }, { path: "app/cli.py", line: 1 }],
    }));
    expect(map.uses).toEqual({ shown: ["app/db.py"], more: 0 });
    expect(map.usedBy).toEqual({ shown: ["app/main.py", "app/cli.py"], more: 0 });
  });

  it("gives up one place to say how many don't fit", () => {
    const imported_by = Array.from({ length: 10 }, (_, i) => ({ path: `f${i}.py`, line: 1 }));
    expect(fileMap(graphFile({ imported_by }), 7).usedBy).toEqual({ shown: ["f0.py", "f1.py", "f2.py", "f3.py", "f4.py", "f5.py"], more: 4 });
    expect(fileMap(graphFile({ imported_by: imported_by.slice(0, 7) }), 7).usedBy.more).toBe(0);
  });

  it("counts packages, not their modules, and never the file itself", () => {
    const map = fileMap(graphFile({
      imports: [outside("os"), outside("os.path"), outside("@scope/kit/button"), outside("@scope/kit"), outside("react"), internal("app/util.py")],
      imported_by: [{ path: "app/util.py", line: 1 }],
    }));
    expect(map.packages).toBe(3);
    expect(map.uses.shown).toEqual([]);
    expect(map.usedBy.shown).toEqual([]);
  });

  it("only counts the files further away, because nothing says which file leads to them", () => {
    expect(fileMap(graphFile({ impact: { direct: 2, total: 9, files: [], truncated: true } })).further).toBe(7);
  });
});

describe("the threads of the map", () => {
  it("end in the middle of each row, also when the other side has more rows", () => {
    expect([0, 1, 2].map((i) => rowMiddle(i, 3, 40, 120))).toEqual([20, 60, 100]);
    expect(rowMiddle(0, 1, 40, 120)).toBe(60);
  });

  it("leave and arrive level", () => {
    expect(thread(60, 20, 80)).toBe("M0 60C40 60 40 20 80 20");
  });
});

describe("byDay", () => {
  const now = new Date(2026, 11, 31, 9, 0);
  const commit = (sha: string, at: Date | null): CommitRow => ({ sha, message: sha, author: null, repository: "a/b", url: null, committed_at: at && at.toISOString() });

  it("puts commits under their day in the reader's time zone, newest first as they came", () => {
    const days = byDay([
      commit("a", new Date(2026, 11, 31, 8, 0)), commit("b", new Date(2026, 11, 31, 0, 1)),
      commit("c", new Date(2026, 11, 30, 23, 59)), commit("d", new Date(2026, 11, 24, 12, 0)), commit("e", new Date(2025, 11, 24, 12, 0)), commit("f", null),
    ], now);
    expect(days.map((d) => d.commits.map((c) => c.sha))).toEqual([["a", "b"], ["c"], ["d"], ["e"], ["f"]]);
    expect(days.slice(0, 2).map((d) => d.label)).toEqual(["Today", "Yesterday"]);
    expect(days[2].label).not.toContain("2026"); // this year goes without saying
    expect(days[3].label).toContain("2025");
    expect(days[4].label).toBe("Date unknown");
  });

  it("says nothing about a time it doesn't know", () => {
    expect(timeOf(null)).toBeNull();
    expect(timeOf(new Date(2026, 0, 1, 14, 5).toISOString())).toMatch(/05/);
  });
});

describe("fileCounts", () => {
  it("counts the files in each folder and everything below it", () => {
    const entry = (path: string, type: "file" | "dir" = "file") => ({ path, type, size: null, secret: false });
    const counts = fileCounts([entry("README.md"), entry("app", "dir"), entry("app/a.py"), entry("app/core", "dir"), entry("app/core/b.py"), entry("empty", "dir")]);
    expect(counts.get("app")).toBe(2);
    expect(counts.get("app/core")).toBe(1);
    expect(counts.get("empty")).toBeUndefined();
  });
});
