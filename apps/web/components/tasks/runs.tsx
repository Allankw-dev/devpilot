"use client";

import { BookText, FlaskConical, ListChecks, type LucideIcon } from "lucide-react";
import { useLayoutEffect, useRef } from "react";

import { FilePath } from "@/components/file-path";
import { Receipt } from "@/components/tasks/receipt";
import { IconTile } from "@/components/ui/row";
import type { Task, TaskKind } from "@/lib/api";
import { inDays } from "@/lib/days";
import { durationLabel, targetLabel, TASK_LABEL, whoLabel } from "@/lib/tasks";
import { cn } from "@/lib/utils";

const ICON: Record<TaskKind, LucideIcon> = { issue_plan: ListChecks, test_draft: FlaskConical, doc_draft: BookText };

/** The runs under their days, with the receipt of the chosen one: beside the list on a wide window, under its row on a smaller one. */
export function Runs({
  tasks,
  selected,
  near,
  onSelect,
  onNear,
}: {
  tasks: Task[];
  selected: Task;
  near: Task | null;
  onSelect: (id: string) => void;
  onNear: (id: string | null) => void;
}) {
  const rows = useRef(new Map<string, HTMLButtonElement>());
  const shown = useRef(selected.id);
  const days = inDays(tasks, (t) => t.created_at);

  // It may have been chosen on the rail, and on a small window the receipt before it folds away: keep its row in sight.
  useLayoutEffect(() => {
    if (shown.current === selected.id) return;
    shown.current = selected.id;
    rows.current.get(selected.id)?.scrollIntoView?.({ block: "nearest" });
  }, [selected.id]);

  const move = (e: React.KeyboardEvent, from: Task) => {
    const at = tasks.indexOf(from);
    const to = tasks[{ ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: tasks.length - 1 }[e.key] ?? -1];
    if (!to) return;
    e.preventDefault();
    onSelect(to.id);
    rows.current.get(to.id)?.focus({ preventScroll: true });
  };

  return (
    <ol
      aria-label="Tasks"
      onPointerLeave={() => onNear(null)}
      style={{ gridTemplateRows: `repeat(${tasks.length + days.length}, auto) 1fr` }}
      className="grid grid-cols-1 items-start gap-x-8 xl:grid-cols-[minmax(0,1fr)_23rem]"
    >
      {days.flatMap((day, d) =>
        day.items.map((task, i) => {
          const Icon = ICON[task.kind];
          const current = task.id === selected.id;
          const failed = task.status === "failed";
          return (
            <li key={task.id} className="contents">
              {i === 0 && <h3 className={cn("px-3 pb-2 text-sm font-medium xl:col-start-1", d > 0 && "pt-6")}>{day.label}</h3>}
              <button
                ref={(row) => {
                  if (row) rows.current.set(task.id, row);
                  else rows.current.delete(task.id);
                }}
                type="button"
                aria-current={current ? "true" : undefined}
                onClick={() => onSelect(task.id)}
                onKeyDown={(e) => move(e, task)}
                onPointerEnter={() => onNear(task.id)}
                onFocus={() => onNear(task.id)}
                onBlur={() => onNear(null)}
                className={cn(
                  "flex w-full scroll-mb-4 scroll-mt-20 items-center gap-3.5 rounded-md px-3 py-2.5 text-left transition-colors hover:bg-foreground/[0.05] focus-visible:-outline-offset-2 xl:col-start-1",
                  near?.id === task.id && "bg-foreground/[0.05]",
                  current && "bg-primary/10 hover:bg-primary/10",
                )}
              >
                <IconTile tone={failed ? "danger" : current ? "primary" : "neutral"}>
                  <Icon className="h-4.5 w-4.5" />
                </IconTile>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm leading-5">
                    {task.kind === "issue_plan" || !task.path ? <span className="font-medium wrap-anywhere">{targetLabel(task)}</span> : <FilePath path={task.path} />}
                  </span>
                  <span className="mt-0.5 block text-xs text-muted-foreground wrap-anywhere">
                    {TASK_LABEL[task.kind]} by {whoLabel(task)}
                    {failed && <span className="text-danger">, failed</span>}
                  </span>
                </span>
                <span className="figure shrink-0 text-right text-xs text-muted-foreground">
                  <time dateTime={task.created_at} title={new Date(task.created_at).toLocaleString()} className="block">
                    {new Date(task.created_at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}
                  </time>
                  <span className="mt-0.5 block">{durationLabel(task.duration_ms)}</span>
                </span>
              </button>
              {current && <Receipt key={task.id} task={task} className="mb-4 mt-2 xl:sticky xl:top-22 xl:col-start-2 xl:row-span-full xl:row-start-1 xl:my-0" />}
            </li>
          );
        }),
      )}
    </ol>
  );
}
