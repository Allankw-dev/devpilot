import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TaskHistoryPage } from "@/components/tasks/task-history";
import type { Task, TaskPage } from "@/lib/api";
import { durationLabel, itemsLabel, targetLabel, taskHref, whoLabel } from "@/lib/tasks";
import { ORG, renderWithQuery, repo } from "./helpers";

const list = vi.fn();
const repos = vi.fn();
let currentOrg: typeof ORG | null = ORG;

vi.mock("@/lib/supabase/token", () => ({ accessToken: async () => "token" }));
vi.mock("@/components/shell/workspace-provider", () => ({
  useWorkspace: () => ({ me: {}, orgs: [], org: currentOrg, select: vi.fn() }),
}));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    taskApi: { list: (...a: unknown[]) => list(...a) },
    orgApi: { ...actual.orgApi, repos: (...a: unknown[]) => repos(...a) },
  };
});

const r = repo();

function task(over: Partial<Task> = {}): Task {
  return {
    id: "t1", kind: "doc_draft", status: "done", error: null, repository_id: r.id, repository: r.full_name,
    path: "app/auth.py", issue_id: null, issue_number: null, issue_title: null, user_id: "u1", user_name: "Ada",
    user_email: "ada@example.com", confidence: "high", items: 3, model: "fake-model", input_tokens: 1200,
    output_tokens: 300, duration_ms: 12_400, created_at: new Date().toISOString(), ...over,
  };
}
const page = (items: Task[], next_before: string | null = null): TaskPage => ({ items, next_before });

beforeEach(() => {
  currentOrg = ORG;
  list.mockReset().mockResolvedValue(page([task()]));
  repos.mockReset().mockResolvedValue([r]);
});

describe("Task history page", () => {
  it("lists what ran, on what, by whom, and links back to the file", async () => {
    renderWithQuery(<TaskHistoryPage />);
    const rows = await screen.findByRole("list", { name: "Tasks" });
    const row = within(rows).getAllByRole("listitem")[0];
    expect(row).toHaveTextContent("Docs draft on app/auth.py in");
    expect(row).toHaveTextContent("Ada");
    expect(row).toHaveTextContent("3 names");
    expect(row).toHaveTextContent("1,500 tokens");
    expect(row).toHaveTextContent("Done");
    expect(within(row).getByRole("link", { name: "app/auth.py" })).toHaveAttribute(
      "href",
      `/repositories/${r.id}?tab=files&path=app%2Fauth.py`,
    );
    expect(list).toHaveBeenCalledWith("token", ORG.id, {
      kind: undefined, repositoryId: undefined, mine: false, failed: false, before: undefined,
    });
  });

  it("shows a failed task's reason as text, and plans link to the Issues tab", async () => {
    list.mockResolvedValue(
      page([
        task({ id: "t2", status: "failed", error: "The AI provider timed out <b>x</b>", items: null, model: null, input_tokens: 0, output_tokens: 0 }),
        task({ id: "t3", kind: "issue_plan", path: null, issue_number: 12, issue_title: "Login should retry", items: 4 }),
      ]),
    );
    renderWithQuery(<TaskHistoryPage />);
    expect(await screen.findByText("The AI provider timed out <b>x</b>")).toBeInTheDocument();
    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "#12 Login should retry" })).toHaveAttribute(
      "href",
      `/repositories/${r.id}?tab=issues`,
    );
    expect(screen.getByText(/4 steps/)).toBeInTheDocument();
  });

  it("filters by kind, repository, mine and failed", async () => {
    renderWithQuery(<TaskHistoryPage />);
    await screen.findByRole("list", { name: "Tasks" });
    await userEvent.click(screen.getByRole("button", { name: "Test drafts" }));
    await userEvent.selectOptions(screen.getByLabelText("Repository"), r.id);
    await userEvent.click(screen.getByLabelText("Only mine"));
    await userEvent.click(screen.getByLabelText("Only failed"));
    expect(list).toHaveBeenLastCalledWith("token", ORG.id, {
      kind: "test_draft", repositoryId: r.id, mine: true, failed: true, before: undefined,
    });
    expect(screen.getByRole("button", { name: "Test drafts" })).toHaveAttribute("aria-pressed", "true");
  });

  it("loads older tasks with the page marker", async () => {
    list.mockResolvedValueOnce(page([task()], "t1")).mockResolvedValueOnce(page([task({ id: "t0", path: "app/old.py" })]));
    renderWithQuery(<TaskHistoryPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Load older tasks" }));
    expect(await screen.findByRole("link", { name: "app/old.py" })).toBeInTheDocument();
    expect(list).toHaveBeenLastCalledWith("token", ORG.id, expect.objectContaining({ before: "t1" }));
    expect(screen.queryByRole("button", { name: "Load older tasks" })).toBeNull();
  });

  it("says how to start when nothing has run, and when filters match nothing", async () => {
    list.mockResolvedValue(page([]));
    renderWithQuery(<TaskHistoryPage />);
    expect(await screen.findByText(/Nothing has run yet/)).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText("Only failed"));
    expect(await screen.findByText("Nothing matches these filters.")).toBeInTheDocument();
  });

  it("asks for a workspace first", () => {
    currentOrg = null;
    renderWithQuery(<TaskHistoryPage />);
    expect(screen.getByText(/Create a workspace/)).toBeInTheDocument();
    expect(list).not.toHaveBeenCalled();
  });
});

describe("task helpers", () => {
  it("labels items, durations and people", () => {
    expect(itemsLabel({ kind: "test_draft", items: 1 })).toBe("1 test");
    expect(itemsLabel({ kind: "issue_plan", items: 2 })).toBe("2 steps");
    expect(itemsLabel({ kind: "doc_draft", items: null })).toBeNull();
    expect(durationLabel(850)).toBe("850 ms");
    expect(durationLabel(12_400)).toBe("12 s");
    expect(durationLabel(125_000)).toBe("2 min 5 s");
    expect(durationLabel(120_000)).toBe("2 min");
    expect(whoLabel({ user_name: null, user_email: null })).toBe("A removed member");
  });

  it("has no link once the repository is gone, and names plans by issue", () => {
    expect(taskHref({ kind: "doc_draft", repository_id: null, path: "a.py" })).toBeNull();
    expect(targetLabel({ kind: "issue_plan", path: null, issue_number: 3, issue_title: null })).toBe("#3");
    expect(targetLabel({ kind: "test_draft", path: "src/a b.ts", issue_number: null, issue_title: null })).toBe("src/a b.ts");
    expect(taskHref({ kind: "test_draft", repository_id: "r", path: "src/a b.ts" })).toBe(
      "/repositories/r?tab=files&path=src%2Fa%20b.ts",
    );
  });
});
