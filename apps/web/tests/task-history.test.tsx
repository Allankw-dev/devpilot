import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TaskHistoryPage } from "@/components/tasks/task-history";
import type { Task, TaskPage } from "@/lib/api";
import { durationLabel, itemsLabel, sumUp, targetLabel, taskHref, torn, whoLabel } from "@/lib/tasks";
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
  it("lists what ran, on what and by whom, with the newest one's receipt open", async () => {
    renderWithQuery(<TaskHistoryPage />);
    const rows = await screen.findByRole("list", { name: "Tasks" });
    const row = within(rows).getByRole("button");
    expect(row).toHaveTextContent("app/auth.py");
    expect(row).toHaveTextContent("Docs draft by Ada");
    expect(row).toHaveTextContent("12 s");
    expect(row).toHaveAttribute("aria-current", "true");
    expect(within(rows).getByRole("heading", { name: "Today" })).toBeInTheDocument();
    const receipt = screen.getByRole("region", { name: "Docs draft on app/auth.py" });
    expect(receipt).toHaveTextContent("Done");
    expect(receipt).toHaveTextContent("3 names");
    expect(receipt).toHaveTextContent("1,500 tokens");
    expect(receipt).toHaveTextContent("The draft itself was never saved.");
    expect(within(receipt).getByRole("link", { name: "Open the file" })).toHaveAttribute("href", `/repositories/${r.id}?tab=files&path=app%2Fauth.py`);
    expect(list).toHaveBeenCalledWith("token", ORG.id, {
      kind: undefined, repositoryId: undefined, mine: false, failed: false, before: undefined,
    });
  });

  it("opens another receipt by pressing its row, by the arrow keys, and from the rail", async () => {
    list.mockResolvedValue(
      page([
        task(),
        task({ id: "t3", kind: "issue_plan", path: null, issue_number: 12, issue_title: "Login should retry", items: 4 }),
        task({ id: "t4", kind: "test_draft", path: "app/old.py", created_at: "2025-03-04T12:00:00Z" }),
      ]),
    );
    const user = userEvent.setup();
    renderWithQuery(<TaskHistoryPage />);
    await user.click(await screen.findByRole("button", { name: /Login should retry/ }));
    const receipt = screen.getByRole("region", { name: "Issue plan on #12 Login should retry" });
    expect(receipt).toHaveTextContent("4 steps");
    expect(within(receipt).getByRole("link", { name: "Open the issues" })).toHaveAttribute("href", `/repositories/${r.id}?tab=issues`);
    expect(screen.getAllByRole("region")).toHaveLength(1); // one receipt at a time

    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("button", { name: /app\/old\.py/ })).toHaveFocus();
    expect(screen.getByRole("region", { name: "Test draft on app/old.py" })).toBeInTheDocument();
    await user.keyboard("{ArrowDown}{Home}");
    expect(screen.getByRole("region", { name: "Docs draft on app/auth.py" })).toBeInTheDocument();

    await user.click(document.querySelector("[data-slip=t3]")!);
    expect(screen.getByRole("button", { name: /Login should retry/ })).toHaveAttribute("aria-current", "true");
  });

  it("sums up the runs, and says when there are older ones", async () => {
    list.mockResolvedValue(page([task({ duration_ms: 9000 }), task({ id: "t2", duration_ms: 20_000 }), task({ id: "t5", status: "failed", duration_ms: 60_000, error: "No." })], "t5"));
    renderWithQuery(<TaskHistoryPage />);
    expect((await screen.findByText("Latest runs")).parentElement).toHaveTextContent("3");
    expect(screen.getByText("Failed", { selector: "dt" }).parentElement).toHaveTextContent("1");
    expect(screen.getByText("Usually takes").parentElement).toHaveTextContent("15 s");
  });

  it("shows a failed task's reason as text, and no way back to a removed repository", async () => {
    list.mockResolvedValue(
      page([task({ id: "t2", status: "failed", error: "The AI provider timed out <b>x</b>", repository_id: null, items: null, model: null, input_tokens: 0, output_tokens: 0 })]),
    );
    renderWithQuery(<TaskHistoryPage />);
    const receipt = await screen.findByRole("region", { name: "Docs draft on app/auth.py" });
    expect(receipt).toHaveTextContent("The AI provider timed out <b>x</b>");
    expect(receipt).toHaveTextContent("(removed)");
    expect(receipt).not.toHaveTextContent("Tokens");
    expect(within(receipt).queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /app\/auth\.py/ })).toHaveTextContent("failed");
  });

  it("filters by kind, repository, mine and failed", async () => {
    renderWithQuery(<TaskHistoryPage />);
    await screen.findByRole("list", { name: "Tasks" });
    await userEvent.click(screen.getByRole("button", { name: "Tests" }));
    await userEvent.selectOptions(screen.getByLabelText("Repository"), r.id);
    await userEvent.click(screen.getByLabelText("Only mine"));
    await userEvent.click(screen.getByLabelText("Only failed"));
    expect(list).toHaveBeenLastCalledWith("token", ORG.id, {
      kind: "test_draft", repositoryId: r.id, mine: true, failed: true, before: undefined,
    });
    expect(screen.getByRole("button", { name: "Tests" })).toHaveAttribute("aria-pressed", "true");
  });

  it("loads older tasks with the page marker", async () => {
    list.mockResolvedValueOnce(page([task()], "t1")).mockResolvedValueOnce(page([task({ id: "t0", path: "app/old.py" })]));
    renderWithQuery(<TaskHistoryPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Load older tasks" }));
    expect(await screen.findByRole("button", { name: /app\/old\.py/ })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Docs draft on app/auth.py" })).toBeInTheDocument(); // the open one stays
    expect(list).toHaveBeenLastCalledWith("token", ORG.id, expect.objectContaining({ before: "t1" }));
    expect(screen.queryByRole("button", { name: "Load older tasks" })).toBeNull();
  });

  it("says how to start when nothing has run", async () => {
    list.mockResolvedValue(page([]));
    renderWithQuery(<TaskHistoryPage />);
    expect(await screen.findByText("Nothing has run yet")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open a repository" })).toHaveAttribute("href", "/repositories");
  });

  it("says when filters match nothing, and can clear them", async () => {
    list.mockImplementation(async (_t, _o, f: { failed: boolean }) => page(f.failed ? [] : [task()]));
    renderWithQuery(<TaskHistoryPage />);
    await userEvent.click(await screen.findByLabelText("Only failed"));
    expect(await screen.findByText("Nothing matches these filters.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(await screen.findByRole("list", { name: "Tasks" })).toBeInTheDocument();
    expect(screen.getByLabelText("Only failed")).not.toBeChecked();
  });

  it("can try again when the history can't be loaded", async () => {
    list.mockRejectedValueOnce(new Error("boom"));
    renderWithQuery(<TaskHistoryPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("list", { name: "Tasks" })).toBeInTheDocument();
  });

  it("asks for a workspace first", () => {
    currentOrg = null;
    renderWithQuery(<TaskHistoryPage />);
    expect(screen.getByRole("link", { name: "Create a workspace" })).toBeInTheDocument();
    expect(list).not.toHaveBeenCalled();
  });
});

describe("task helpers", () => {
  it("sums up runs: the usual time is the middle one of those that worked", () => {
    const run = (status: Task["status"], duration_ms: number) => ({ status, duration_ms, input_tokens: 10, output_tokens: 5 });
    expect(sumUp([run("done", 9), run("done", 1), run("done", 5), run("failed", 999)])).toEqual({ failed: 1, usually: 5, tokens: 60 });
    expect(sumUp([run("done", 4), run("done", 8)]).usually).toBe(6);
    expect(sumUp([run("failed", 3)]).usually).toBeNull();
    expect(sumUp([])).toEqual({ failed: 0, usually: null, tokens: 0 });
  });

  it("draws the torn foot from one side to the other", () => {
    expect(torn(2, 4)).toBe("polygon(0% 0%, 100% 0%, 100% calc(100% - 4px), 75% 100%, 50% calc(100% - 4px), 25% 100%, 0% calc(100% - 4px))");
  });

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
