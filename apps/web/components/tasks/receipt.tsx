import { ArrowRight } from "lucide-react";
import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";
import type { Task } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { durationLabel, itemsLabel, targetLabel, TASK_LABEL, taskHref, torn, whoLabel } from "@/lib/tasks";
import { cn } from "@/lib/utils";

const TORN = torn(22, 7);
const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

function Line({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline gap-2">
      <dt className="shrink-0 text-muted-foreground">{name}</dt>
      <span aria-hidden className="min-w-3 flex-1 border-b border-dotted border-border-strong" />
      <dd className="figure max-w-[70%] text-right wrap-anywhere">{children}</dd>
    </div>
  );
}

/** What is known about one run. The plan or draft itself was never saved, so this is all there is of it. */
export function Receipt({ task, className }: { task: Task; className?: string }) {
  const href = taskHref(task);
  const plan = task.kind === "issue_plan";
  const failed = task.status === "failed";
  return (
    <div className={cn("prints receipt min-w-0", className)}>
      <section aria-label={`${TASK_LABEL[task.kind]} on ${targetLabel(task)}`} className="bg-card px-6 pb-10 pt-6 dark:bg-elevated" style={{ clipPath: TORN }}>
        <div className="flex items-start justify-between gap-4">
          <h2 className="text-lg font-medium">{TASK_LABEL[task.kind]}</h2>
          <span className={cn("stamp mt-0.5 rounded-sm border-2 px-2 py-0.5 text-sm font-semibold", failed ? "border-danger text-danger" : "border-success text-success")}>
            {failed ? "Failed" : "Done"}
          </span>
        </div>
        <p className={cn("mt-1 wrap-anywhere", plan ? "text-sm" : "font-mono text-[0.8125rem]")}>{targetLabel(task)}</p>
        {failed && task.error && <p className="mt-3 text-sm text-danger">{task.error}</p>}

        <dl className="mt-5 grid gap-2 border-t border-dashed border-border-strong pt-5 text-[0.8125rem]">
          <Line name="Repository">
            {task.repository}
            {!task.repository_id && " (removed)"}
          </Line>
          <Line name="Run by">{whoLabel(task)}</Line>
          <Line name="On">
            <time dateTime={task.created_at}>
              {formatDate(task.created_at)}, {time(task.created_at)}
            </time>
          </Line>
          <Line name="Took">{durationLabel(task.duration_ms)}</Line>
          {itemsLabel(task) && <Line name="Result">{itemsLabel(task)}</Line>}
          {task.confidence && <Line name="Confidence">{task.confidence}</Line>}
          {task.model && (
            <Line name="Model">
              <span className="font-mono text-xs">{task.model}</span>
            </Line>
          )}
        </dl>
        {task.input_tokens + task.output_tokens > 0 && (
          <dl className="mt-4 grid gap-2 border-t border-dashed border-border-strong pt-4 text-[0.8125rem]">
            <Line name="Tokens sent">{task.input_tokens.toLocaleString()}</Line>
            <Line name="Tokens received">{task.output_tokens.toLocaleString()}</Line>
            <Line name="Total">
              <span className="font-medium">{(task.input_tokens + task.output_tokens).toLocaleString()} tokens</span>
            </Line>
          </dl>
        )}

        <p className="mt-5 border-t border-dashed border-border-strong pt-4 text-xs leading-5 text-muted-foreground">
          {failed ? "Nothing came of this one." : `The ${plan ? "plan" : "draft"} itself was never saved.`}{" "}
          {href ? `Run it again from ${plan ? "the repository’s issues" : "the file"}.` : "Its repository is no longer in DevPilot."}
        </p>
        {href && (
          <Link href={href} className={cn(buttonVariants({ size: "sm" }), "group mt-3")}>
            {plan ? "Open the issues" : "Open the file"}
            <ArrowRight aria-hidden className="h-3.5 w-3.5 transition-transform duration-(--time-quick) group-hover:translate-x-0.5" />
          </Link>
        )}
      </section>
    </div>
  );
}
