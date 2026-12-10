"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";

import { PageHeader } from "@/components/page-header";
import { useWorkspace } from "@/components/shell/workspace-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select } from "@/components/ui/input";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { orgApi, taskApi, type Task, type TaskKind } from "@/lib/api";
import { ago } from "@/lib/format";
import { accessToken } from "@/lib/supabase/token";
import { TASK_LABEL, durationLabel, itemsLabel, targetLabel, taskHref, whoLabel } from "@/lib/tasks";
import { cn } from "@/lib/utils";

const KINDS: { value: TaskKind | ""; label: string }[] = [
  { value: "", label: "All" },
  { value: "issue_plan", label: "Issue plans" },
  { value: "test_draft", label: "Test drafts" },
  { value: "doc_draft", label: "Docs drafts" },
];

export function TaskHistoryPage() {
  const { org } = useWorkspace();
  return (
    <>
      <PageHeader
        title="Task history"
        description="Every issue plan, test draft and docs draft run in this workspace: who ran it, on what, and how it went. The plans and drafts themselves are never saved."
      />
      {org ? (
        <TaskHistory orgId={org.id} />
      ) : (
        <p className="text-sm text-muted-foreground">Create a workspace on the dashboard first.</p>
      )}
    </>
  );
}

export function TaskHistory({ orgId }: { orgId: string }) {
  const [kind, setKind] = useState<TaskKind | "">("");
  const [repoId, setRepoId] = useState("");
  const [mine, setMine] = useState(false);
  const [failed, setFailed] = useState(false);

  const repos = useQuery({
    queryKey: ["org", orgId, "repos"],
    queryFn: async () => orgApi.repos(await accessToken(), orgId),
  });
  const list = useInfiniteQuery({
    queryKey: ["org", orgId, "tasks", kind, repoId, mine, failed],
    queryFn: async ({ pageParam }) =>
      taskApi.list(await accessToken(), orgId, {
        kind: kind || undefined,
        repositoryId: repoId || undefined,
        mine,
        failed,
        before: pageParam,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next_before ?? undefined,
  });
  const tasks = list.data?.pages.flatMap((p) => p.items) ?? [];
  const filtered = kind !== "" || repoId !== "" || mine || failed;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1" role="group" aria-label="Kind of task">
          {KINDS.map((k) => (
            <button
              key={k.value || "all"}
              type="button"
              aria-pressed={kind === k.value}
              onClick={() => setKind(k.value)}
              className={cn(
                "rounded-md border border-border px-2.5 py-1.5 text-xs",
                kind === k.value ? "bg-muted font-medium" : "hover:bg-muted",
              )}
            >
              {k.label}
            </button>
          ))}
        </div>
        <label className="sr-only" htmlFor="task-repo">
          Repository
        </label>
        <Select id="task-repo" value={repoId} onChange={(e) => setRepoId(e.target.value)}>
          <option value="">All repositories</option>
          {(repos.data ?? []).map((r) => (
            <option key={r.id} value={r.id}>
              {r.full_name}
            </option>
          ))}
        </Select>
        <label className="flex items-center gap-1.5 text-xs">
          <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />
          Only mine
        </label>
        <label className="flex items-center gap-1.5 text-xs">
          <input type="checkbox" checked={failed} onChange={(e) => setFailed(e.target.checked)} />
          Only failed
        </label>
      </div>

      {list.isPending && <LoadingState>Loading the history…</LoadingState>}
      {list.isError && <ErrorState onRetry={() => list.refetch()}>Couldn’t load the task history.</ErrorState>}
      {list.isSuccess && tasks.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {filtered
            ? "Nothing matches these filters."
            : "Nothing has run yet. Plan an issue from a repository’s Issues tab, or draft tests or docs for a file from its Files tab."}
        </p>
      )}

      {tasks.length > 0 && (
        <Card>
          <ul className="divide-y divide-border" aria-label="Tasks">
            {tasks.map((task) => (
              <TaskRow key={task.id} task={task} />
            ))}
          </ul>
        </Card>
      )}

      {list.hasNextPage && (
        <div className="mt-3">
          <Button size="sm" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
            {list.isFetchingNextPage ? "Loading…" : "Load older tasks"}
          </Button>
        </div>
      )}
      {list.isFetchNextPageError && <ErrorState className="mt-2">Couldn’t load older tasks.</ErrorState>}
    </div>
  );
}

function TaskRow({ task }: { task: Task }) {
  const href = taskHref(task);
  const target = targetLabel(task);
  const items = itemsLabel(task);
  const tokens = task.input_tokens + task.output_tokens;
  return (
    <li className="flex flex-wrap items-start gap-x-4 gap-y-1 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-sm">
          <span className="font-medium">{TASK_LABEL[task.kind]}</span>
          <span className="text-muted-foreground"> on </span>
          {href ? (
            <Link
              href={href}
              className={cn("break-all text-primary hover:underline", task.kind !== "issue_plan" && "font-mono text-[0.8125rem]")}
            >
              {target}
            </Link>
          ) : (
            <span className={cn("break-all", task.kind !== "issue_plan" && "font-mono text-[0.8125rem]")}>{target}</span>
          )}
          <span className="text-muted-foreground"> in {task.repository}</span>
          {!task.repository_id && <span className="text-muted-foreground"> (removed)</span>}
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {whoLabel(task)} ·{" "}
          <time dateTime={task.created_at} title={new Date(task.created_at).toLocaleString()}>
            {ago(task.created_at)}
          </time>{" "}
          · took {durationLabel(task.duration_ms)}
          {items && ` · ${items}`}
          {task.confidence && ` · ${task.confidence} confidence`}
          {task.model && (
            <>
              {" · "}
              <span className="font-mono">{task.model}</span>
            </>
          )}
          {tokens > 0 && ` · ${tokens.toLocaleString()} tokens`}
        </p>
        {task.status === "failed" && task.error && <p className="mt-1 text-xs text-danger">{task.error}</p>}
      </div>
      <Badge tone={task.status === "done" ? "success" : "danger"}>{task.status === "done" ? "Done" : "Failed"}</Badge>
    </li>
  );
}
