import type { Task, TaskKind } from "@/lib/api";

export const TASK_LABEL: Record<TaskKind, string> = {
  issue_plan: "Issue plan",
  test_draft: "Test draft",
  doc_draft: "Docs draft",
};

const ITEM_WORDS: Record<TaskKind, [string, string]> = {
  issue_plan: ["step", "steps"],
  test_draft: ["test", "tests"],
  doc_draft: ["name", "names"],
};

/** "3 steps", "1 test", "12 names"; null when the task didn't finish. */
export function itemsLabel(task: Pick<Task, "kind" | "items">): string | null {
  if (task.items === null) return null;
  const [one, many] = ITEM_WORDS[task.kind];
  return `${task.items} ${task.items === 1 ? one : many}`;
}

/** "850 ms", "12 s", "2 min 5 s". */
export function durationLabel(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const rest = s % 60;
  return rest ? `${Math.floor(s / 60)} min ${rest} s` : `${Math.floor(s / 60)} min`;
}

/** Who ran it: a name, else an email, else a removed account. */
export function whoLabel(task: Pick<Task, "user_name" | "user_email">): string {
  return task.user_name || task.user_email || "A removed member";
}

/** Where to run it again: the file in the viewer, or the repository's Issues tab. */
export function taskHref(task: Pick<Task, "kind" | "repository_id" | "path">): string | null {
  if (!task.repository_id) return null;
  const base = `/repositories/${task.repository_id}`;
  if (task.kind === "issue_plan") return `${base}?tab=issues`;
  return task.path ? `${base}?tab=files&path=${encodeURIComponent(task.path)}` : null;
}

/** What it ran on: a file path, or "#12 Title". */
export function targetLabel(task: Pick<Task, "kind" | "path" | "issue_number" | "issue_title">): string {
  if (task.kind === "issue_plan") {
    const n = task.issue_number !== null ? `#${task.issue_number}` : "An issue";
    return task.issue_title ? `${n} ${task.issue_title}` : n;
  }
  return task.path ?? "A file";
}
