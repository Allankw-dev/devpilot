import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { IndexCell } from "@/components/index-cell";
import type { RepoIndex } from "@/lib/api";
import { indexNote } from "@/lib/graph";
import { INDEX_LABEL } from "@/lib/labels";
import { repo } from "./helpers";

const QUEUED = "2026-12-13T08:00:00Z";
const AFTER = "2026-12-13T08:01:00Z";
const BEFORE = "2026-12-12T08:00:00Z";

function show(index: Partial<RepoIndex>) {
  return render(
    <IndexCell
      repo={repo({ index: { ...repo().index, ...index } })}
      canIndex
      busy={false}
      onStart={vi.fn()}
      onCancel={vi.fn()}
      cancelling={false}
    />,
  );
}

describe("<IndexCell> and the dependency map", () => {
  it("shows a map without AI search as ready, with the reason AI search is missing", () => {
    show({ status: "mapped", mapped_files: 157, mapped_at: AFTER, queued_at: QUEUED, error: "AI search isn't set up." });
    expect(screen.getByText("Map ready")).toBeInTheDocument();
    expect(screen.getByText(/Dependency map: 157 files/)).toBeInTheDocument();
    expect(screen.getByText("AI search isn't set up.")).not.toHaveClass("text-danger");
    expect(screen.getByRole("button", { name: "Re-index" })).toBeInTheDocument();
    expect(screen.queryByText(/AI search still uses/)).not.toBeInTheDocument();
  });

  it("says only AI search failed when this run built the map first", () => {
    show({ status: "failed", mapped_files: 1, mapped_at: AFTER, queued_at: QUEUED, error: "Rate limited." });
    expect(screen.getByText("AI search failed")).toBeInTheDocument();
    expect(screen.getByText(/Dependency map: 1 file ·/)).toBeInTheDocument();
  });

  it("calls it a plain failure when the map is from an earlier run, or there is none", () => {
    const { unmount } = show({ status: "failed", mapped_files: 3, mapped_at: BEFORE, queued_at: QUEUED });
    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.getByText(/Still the earlier map: 3 files/)).toBeInTheDocument(); // it is what Impact and the briefs still read
    unmount();
    show({ status: "failed", queued_at: QUEUED });
    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.getByText("Dependency map: not finished")).toBeInTheDocument();
  });

  it("says AI search still works from the last finished index", () => {
    show({ status: "mapped", mapped_at: AFTER, searchable: true });
    expect(screen.getByText("AI search still uses the last finished index.")).toBeInTheDocument();
  });

  it("shows which of the two steps is running", () => {
    const { unmount } = show({ status: "running", queued_at: QUEUED, mapped_at: null });
    expect(screen.getByText("Dependency map: comes first")).toBeInTheDocument();
    expect(screen.getByText("AI search: not ready yet")).toBeInTheDocument();
    unmount();
    show({ status: "running", queued_at: QUEUED, mapped_at: AFTER, mapped_files: 34, files: 12 });
    expect(screen.getByText(/Dependency map: 34 files/)).toBeInTheDocument();
    expect(screen.getByText("AI search: 12 files read so far")).toBeInTheDocument();
  });

  it("does not say that for an index that is finished", () => {
    show({ status: "ready", mapped_at: AFTER, searchable: true });
    expect(screen.queryByText(/AI search still uses/)).not.toBeInTheDocument();
  });
});

describe("a job that waits long", () => {
  const longAgo = () => new Date(Date.now() - 5 * 60_000).toISOString();

  it("says what to do when it never starts", () => {
    show({ status: "queued", queued_at: longAgo() });
    expect(screen.getByText(/cancel it and start it again/)).toBeInTheDocument();
  });

  it("doesn't suggest cancelling one that is waiting for its next automatic try", () => {
    show({ status: "queued", queued_at: longAgo(), error: "Rate limited. Retrying automatically." });
    expect(screen.getByText(/Retrying automatically/)).toBeInTheDocument();
    expect(screen.queryByText(/cancel it and start it again/)).not.toBeInTheDocument();
  });
});

describe("labels and notes", () => {
  it("names the map-only state in the repository list", () => {
    expect(INDEX_LABEL.mapped).toBe("Map ready");
  });
  it("does not claim there are no source files when the index stopped before the map", () => {
    expect(indexNote("failed", 0)).toMatch(/stopped before the graph was built/);
    expect(indexNote("cancelled", 0)).toMatch(/stopped before the graph was built/);
  });
});
