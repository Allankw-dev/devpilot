"use client";

import { useInfiniteQuery, useMutation } from "@tanstack/react-query";
import { CircleCheck, CircleDot } from "lucide-react";
import { useState } from "react";

import { IssuePlanView } from "@/components/repositories/issue-plan";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { IconTile, Row, ROW_LINK } from "@/components/ui/row";
import { Segmented } from "@/components/ui/segmented";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { ApiError, issueApi, type Repo } from "@/lib/api";
import { ago } from "@/lib/format";
import { accessToken } from "@/lib/supabase/token";
import { useDebounced } from "@/lib/use-debounced";

const PAGE = 30;
const STATES = [
  { value: "open", label: "Open" },
  { value: "closed", label: "Closed" },
  { value: "all", label: "All" },
] as const;

/** The repository's issues. Members and above can ask for a read-only plan of any of them. */
export function RepoIssues({ orgId, repo, canPlan }: { orgId: string; repo: Repo; canPlan: boolean }) {
  const repoId = repo.id;
  const [state, setState] = useState<(typeof STATES)[number]["value"]>("open");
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
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented label="Issue state" value={state} onChange={setState} options={STATES} />
        <label className="sr-only" htmlFor="issue-search">
          Search issues
        </label>
        <Input
          id="issue-search"
          type="search"
          placeholder="Search issue titles"
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="min-w-0 flex-1 basis-48 sm:max-w-72"
        />
      </div>

      {issues.isPending && (
        <Card>
          <SkeletonRows label="Loading issues…" />
        </Card>
      )}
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
              <Row key={i.id} className="gap-x-3 text-sm">
                <IconTile>{i.state === "closed" ? <CircleCheck className="h-4.5 w-4.5" /> : <CircleDot className="h-4.5 w-4.5" />}</IconTile>
                <div className="min-w-0 flex-1">
                  <a href={i.html_url} target="_blank" rel="noopener noreferrer" className={ROW_LINK}>
                    {i.title}
                  </a>
                  {i.state === "closed" && <Badge className="ml-2">closed</Badge>}
                  <p className="figure mt-0.5 text-xs text-muted-foreground">
                    #{i.number} · {i.author ?? "unknown"} · {i.comments} {i.comments === 1 ? "comment" : "comments"} · {ago(i.updated_at)}
                  </p>
                </div>
                {canPlan && (
                  <Button
                    size="sm"
                    className="relative z-10"
                    aria-label={`Plan issue #${i.number}`}
                    onClick={() => plan.mutate(i.id)}
                    disabled={plan.isPending}
                  >
                    {plan.isPending && plan.variables === i.id ? "Planning…" : "Plan"}
                  </Button>
                )}
                {plan.variables === i.id && !plan.isIdle && (
                  // Above the link that covers the row, so its own links and text can be used.
                  <div className="relative z-10 min-w-0 basis-full pt-1">
                    {plan.isPending && <LoadingState>Reading the issue and the code…</LoadingState>}
                    {plan.isError && (
                      <ErrorState onRetry={() => plan.mutate(i.id)}>
                        {plan.error instanceof ApiError ? plan.error.message : "Couldn’t plan this issue."}
                      </ErrorState>
                    )}
                    {plan.isSuccess && <IssuePlanView plan={plan.data} repo={repo} onClose={() => plan.reset()} />}
                  </div>
                )}
              </Row>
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
