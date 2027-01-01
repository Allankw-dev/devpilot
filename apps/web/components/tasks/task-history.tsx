"use client";

import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";

import { PageHeader } from "@/components/page-header";
import { useWorkspace } from "@/components/shell/workspace-provider";
import { Runs } from "@/components/tasks/runs";
import { Slips } from "@/components/tasks/slips";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox, Select } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton, SkeletonRows } from "@/components/ui/skeleton";
import { Slab } from "@/components/ui/slab";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { orgApi, taskApi, type TaskKind } from "@/lib/api";
import { accessToken } from "@/lib/supabase/token";
import { cn } from "@/lib/utils";

type Filters = { kind: TaskKind | ""; repoId: string; mine: boolean; failed: boolean };
const ALL: Filters = { kind: "", repoId: "", mine: false, failed: false };

const KINDS = [
  { value: "", label: "All" },
  { value: "issue_plan", label: "Plans" },
  { value: "test_draft", label: "Tests" },
  { value: "doc_draft", label: "Docs" },
] as const;

export function TaskHistoryPage() {
  const { org } = useWorkspace();
  return (
    <>
      <PageHeader
        title="Task history"
        description={org ? "Who ran an issue plan, a test draft or a docs draft, on what, and how it went. The plans and drafts themselves are never saved." : undefined}
      />
      {org ? (
        // Another workspace starts afresh: its runs and repositories are others.
        <TaskHistory key={org.id} orgId={org.id} />
      ) : (
        <EmptyState
          title="No workspace yet"
          action={
            <Link href="/dashboard" className={buttonVariants({ variant: "primary" })}>
              Create a workspace
            </Link>
          }
        >
          Tasks run in a workspace’s repositories.
        </EmptyState>
      )}
    </>
  );
}

function FilterBar({ orgId, filters, onChange }: { orgId: string; filters: Filters; onChange: (f: Filters) => void }) {
  const repos = useQuery({
    queryKey: ["org", orgId, "repos"],
    queryFn: async () => orgApi.repos(await accessToken(), orgId),
  });
  const set = (change: Partial<Filters>) => onChange({ ...filters, ...change });
  return (
    <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-3">
      <Segmented label="Kind of task" options={KINDS} value={filters.kind} onChange={(kind) => set({ kind })} />
      <label className="sr-only" htmlFor="task-repo">
        Repository
      </label>
      <Select id="task-repo" value={filters.repoId} onChange={(e) => set({ repoId: e.target.value })}>
        <option value="">All repositories</option>
        {(repos.data ?? []).map((r) => (
          <option key={r.id} value={r.id}>
            {r.full_name}
          </option>
        ))}
      </Select>
      <span className="flex gap-4">
        <label className="flex h-9 cursor-pointer items-center gap-2 text-sm">
          <Checkbox checked={filters.mine} onChange={(e) => set({ mine: e.target.checked })} />
          Only mine
        </label>
        <label className="flex h-9 cursor-pointer items-center gap-2 text-sm">
          <Checkbox checked={filters.failed} onChange={(e) => set({ failed: e.target.checked })} />
          Only failed
        </label>
      </span>
    </div>
  );
}

function Loading() {
  return (
    <>
      <Skeleton className="mb-5 h-9 w-80 max-w-full" />
      <Slab className="p-5">
        <Skeleton className="h-9 w-72 max-w-full" />
        <div className="mt-8 flex h-36 items-start gap-2 overflow-hidden">
          {["h-3/5", "h-2/5", "h-5/6", "h-1/2", "h-1/3", "h-3/4", "h-2/5", "h-full", "h-3/5", "h-1/3", "h-2/3", "h-1/2"].map((height, i) => (
            <Skeleton key={i} className={cn("w-3.5 shrink-0", height)} />
          ))}
        </div>
      </Slab>
      <Card className="mt-6">
        <SkeletonRows label="Loading the history…" rows={5} />
      </Card>
    </>
  );
}

export function TaskHistory({ orgId }: { orgId: string }) {
  const [filters, setFilters] = useState(ALL);
  const [chosen, setChosen] = useState<string | null>(null);
  const [nearId, setNear] = useState<string | null>(null);
  const { kind, repoId, mine, failed } = filters;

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
    placeholderData: keepPreviousData, // a new filter swaps the runs when they are there, without an empty page in between
  });

  if (list.isPending) return <Loading />;
  const tasks = list.data?.pages.flatMap((p) => p.items) ?? [];
  const filtered = kind !== "" || repoId !== "" || mine || failed;
  const selected = tasks.find((t) => t.id === chosen) ?? tasks[0];
  const near = tasks.find((t) => t.id === nearId) ?? null;

  if (list.isSuccess && tasks.length === 0 && !filtered && !list.isPlaceholderData)
    return (
      <EmptyState
        title="Nothing has run yet"
        action={
          <Link href="/repositories" className={buttonVariants({ variant: "primary" })}>
            Open a repository
          </Link>
        }
      >
        Plan an issue from a repository’s Issues tab, or draft tests or docs for a file from its Files tab.
      </EmptyState>
    );

  const shared = { selected, near, onSelect: setChosen, onNear: setNear };
  return (
    <div aria-busy={list.isPlaceholderData}>
      <FilterBar orgId={orgId} filters={filters} onChange={setFilters} />
      {list.isError && tasks.length === 0 && <ErrorState onRetry={() => list.refetch()}>Couldn’t load the task history.</ErrorState>}
      {list.isSuccess && !selected && (
        <p className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          Nothing matches these filters.
          <Button size="sm" onClick={() => setFilters(ALL)}>
            Clear filters
          </Button>
        </p>
      )}
      {selected && (
        <div className={cn("grid gap-7 transition-opacity duration-(--time-quick)", list.isPlaceholderData && "opacity-60")}>
          <Slips tasks={tasks} more={list.hasNextPage} {...shared} />
          <Runs tasks={tasks} {...shared} />
        </div>
      )}
      {list.hasNextPage && (
        <Button className="mt-5" disabled={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
          {list.isFetchingNextPage ? "Loading…" : "Load older tasks"}
        </Button>
      )}
      {list.isFetchNextPageError && <ErrorState className="mt-2">Couldn’t load older tasks.</ErrorState>}
    </div>
  );
}
