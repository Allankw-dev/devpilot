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

/** What a number of runs come to: how many failed, how long one that worked usually takes (the middle one), and all tokens. */
export function sumUp(tasks: readonly Pick<Task, "status" | "duration_ms" | "input_tokens" | "output_tokens">[]) {
  const times = tasks.filter((t) => t.status === "done").map((t) => t.duration_ms).sort((a, b) => a - b);
  const middle = Math.floor(times.length / 2);
  return {
    failed: tasks.length - times.length,
    usually: times.length === 0 ? null : times.length % 2 ? times[middle] : (times[middle - 1] + times[middle]) / 2,
    tokens: tasks.reduce((sum, t) => sum + t.input_tokens + t.output_tokens, 0),
  };
}

/** The outline of a piece of paper torn off at the foot, for `clip-path`: `teeth` points, each `depth` pixels deep, at any width. */
export function torn(teeth: number, depth: number): string {
  const foot = Array.from({ length: teeth * 2 + 1 }, (_, i) => {
    const x = Number((100 - (i * 50) / teeth).toFixed(2));
    return `${x}% ${i % 2 ? "100%" : `calc(100% - ${depth}px)`}`;
  });
  return `polygon(0% 0%, 100% 0%, ${foot.join(", ")})`;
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
