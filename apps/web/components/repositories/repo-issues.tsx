"use client";

import { useInfiniteQuery, useMutation } from "@tanstack/react-query";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { IssuePlanView } from "@/components/repositories/issue-plan";
import { ApiError, issueApi, type Repo } from "@/lib/api";
import { ago } from "@/lib/format";
import { accessToken } from "@/lib/supabase/token";
import { useDebounced } from "@/lib/use-debounced";
import { cn } from "@/lib/utils";

const PAGE = 30;
const STATES = ["open", "closed", "all"] as const;

/** The repository's issues. Members and above can ask for a read-only plan of any of them. */
export function RepoIssues({ orgId, repo, canPlan }: { orgId: string; repo: Repo; canPlan: boolean }) {
  const repoId = repo.id;
  const [state, setState] = useState<(typeof STATES)[number]>("open");
  const [text, setText] = useState("");
  const q = useDebounced(text);
  const issues = useInfiniteQuery({
    queryKey: ["org", orgId, "repo", repoId, "issues", state, q],
    queryFn: async ({ pageParam }) =>
      issueApi.list(await accessToken(), orgId, state, { repoId, q, limit: PAGE, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, all) => (last.length === PAGE ? all.length * PAGE : undefined),
  });
  const rows = issues.data?.pages.flat() ?? [];
  // One plan at a time: a new click replaces the one shown. Nothing is saved, so closing it is final.
  const plan = useMutation({
    mutationFn: async (issueId: string) => issueApi.plan(await accessToken(), orgId, issueId),
  });

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex gap-1" role="group" aria-label="Issue state">
          {STATES.map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={state === s}
              onClick={() => setState(s)}
              className={cn(
                "rounded-md border border-border px-2.5 py-1.5 text-xs capitalize",
                state === s ? "bg-muted font-medium" : "hover:bg-muted",
              )}
            >
              {s}
            </button>
          ))}
        </div>
        <label className="sr-only" htmlFor="issue-search">
          Search issues
        </label>
        <Input
          id="issue-search"
          type="search"
          placeholder="Search issue titles"
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="w-64 max-w-full"
        />
      </div>

      {issues.isPending && <LoadingState>Loading issues…</LoadingState>}
      {issues.isError && (
        <ErrorState onRetry={() => issues.refetch()}>Couldn’t load issues.</ErrorState>
      )}
      {issues.isSuccess && rows.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {q ? "No issues match your search." : state === "all" ? "No issues." : `No ${state} issues.`}
        </p>
      )}
      {rows.length > 0 && (
        <Card>
          <ul className="divide-y divide-border">
            {rows.map((i) => (
              <li key={i.id} className="px-4 py-2.5 text-sm">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <a href={i.html_url} target="_blank" rel="noopener noreferrer" className="font-medium hover:underline">
                      {i.title}
                    </a>
                    {i.state === "closed" && <Badge className="ml-2">closed</Badge>}
                    <p className="text-xs text-muted-foreground">
                      #{i.number} · {i.author ?? "unknown"} · {i.comments} {i.comments === 1 ? "comment" : "comments"} ·{" "}
                      {ago(i.updated_at)}
                    </p>
                  </div>
                  {canPlan && (
                    <Button
                      size="sm"
                      aria-label={`Plan issue #${i.number}`}
                      onClick={() => plan.mutate(i.id)}
                      disabled={plan.isPending}
                    >
                      {plan.isPending && plan.variables === i.id ? "Planning…" : "Plan"}
                    </Button>
                  )}
                </div>
                {plan.variables === i.id && !plan.isIdle && (
                  <div className="mt-3">
                    {plan.isPending && <LoadingState>Reading the issue and the code…</LoadingState>}
                    {plan.isError && (
                      <ErrorState onRetry={() => plan.mutate(i.id)}>
                        {plan.error instanceof ApiError ? plan.error.message : "Couldn’t plan this issue."}
                      </ErrorState>
                    )}
                    {plan.isSuccess && <IssuePlanView plan={plan.data} repo={repo} onClose={() => plan.reset()} />}
                  </div>
                )}
              </li>
            ))}
          </ul>
          {issues.hasNextPage && (
            <div className="border-t border-border p-3 text-center">
              <Button size="sm" onClick={() => issues.fetchNextPage()} disabled={issues.isFetchingNextPage}>
                {issues.isFetchingNextPage ? "Loading…" : "Load more"}
              </Button>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
