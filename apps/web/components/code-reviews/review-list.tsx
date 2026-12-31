"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { useState } from "react";

import { ReviewBadge } from "@/components/review-badge";
import { RiskMark } from "@/components/risk-mark";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { Row, RowAction, RowLink, RowStatus } from "@/components/ui/row";
import { Segmented } from "@/components/ui/segmented";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { ApiError, orgApi, reviewApi, type PullRequestRow } from "@/lib/api";
import { ago } from "@/lib/format";
import { cancelErrorMessage } from "@/lib/cancel";
import { accessToken } from "@/lib/supabase/token";
import { useDebounced } from "@/lib/use-debounced";

const PAGE = 30;

/** Starting a review costs AI tokens, so here it is a deliberate click. (An admin can turn on automatic
 * reviews per repository; those start from GitHub's events, not from this list.) */
export function reviewActionLabel(row: PullRequestRow): "Review" | "Retry" | "Review again" | "Re-run" {
  const r = row.review;
  if (!r) return "Review";
  if (r.status === "failed") return "Retry";
  if (r.status === "cancelled") return "Review";
  return r.stale ? "Review again" : "Re-run";
}

/**
 * Pull requests with their AI review status. With `repoId` it lists one repository's pull requests;
 * without, it adds a repository filter.
 */
export function ReviewList({ orgId, canReview, repoId }: { orgId: string; canReview: boolean; repoId?: string }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<"open" | "all">("open");
  const [repoFilter, setRepoFilter] = useState("");
  const [text, setText] = useState("");
  const q = useDebounced(text);
  const effectiveRepo = repoId ?? (repoFilter || undefined);

  const repos = useQuery({
    queryKey: ["org", orgId, "repos"],
    queryFn: async () => orgApi.repos(await accessToken(), orgId),
    enabled: !repoId,
  });
  const list = useInfiniteQuery({
    queryKey: ["org", orgId, "pull-requests", state, effectiveRepo ?? "", q],
    queryFn: async ({ pageParam }) =>
      reviewApi.list(await accessToken(), orgId, state, { repoId: effectiveRepo, q, limit: PAGE, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, all) => (last.length === PAGE ? all.length * PAGE : undefined),
    refetchInterval: (query) =>
      query.state.data?.pages.flat().some((r) => r.review?.status === "queued" || r.review?.status === "running")
        ? 3000
        : false,
  });
  const start = useMutation({
    mutationFn: async (v: { row: PullRequestRow; force: boolean }) =>
      reviewApi.start(await accessToken(), orgId, v.row.id, v.force),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["org", orgId, "pull-requests"] }),
  });
  const cancel = useMutation({
    mutationFn: async (row: PullRequestRow) => reviewApi.cancel(await accessToken(), orgId, row.id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["org", orgId, "pull-requests"] }),
  });
  const cancelMessage = cancel.isError ? cancelErrorMessage(cancel.error) : null;
  const rows = list.data?.pages.flat() ?? [];

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented
          label="Pull request state"
          value={state}
          onChange={setState}
          options={[
            { value: "open", label: "Open" },
            { value: "all", label: "All" },
          ]}
        />
        {!repoId && (
          <>
            <label className="sr-only" htmlFor="review-repo">
              Repository
            </label>
            <Select id="review-repo" value={repoFilter} onChange={(e) => setRepoFilter(e.target.value)}>
              <option value="">All repositories</option>
              {(repos.data ?? []).map((r) => (
                <option key={r.id} value={r.id}>
                  {r.full_name}
                </option>
              ))}
            </Select>
          </>
        )}
        <label className="sr-only" htmlFor="review-search">
          Search pull requests
        </label>
        <Input
          id="review-search"
          type="search"
          placeholder="Search pull request titles"
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="w-full sm:w-64"
        />
      </div>

      {list.isPending && (
        <Card>
          <SkeletonRows label="Loading pull requests…" />
        </Card>
      )}
      {list.isError && (
        <ErrorState onRetry={() => list.refetch()}>Couldn’t load pull requests.</ErrorState>
      )}
      {start.isError && (
        <ErrorState className="mb-2">{start.error instanceof ApiError ? start.error.message : "Could not start the review."}</ErrorState>
      )}
      {list.isSuccess && rows.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {q ? "No pull requests match your search." : state === "open" ? "No open pull requests." : "No pull requests."}
        </p>
      )}

      {cancelMessage && <ErrorState className="mb-3">{cancelMessage}</ErrorState>}

      {rows.length > 0 && (
        <Card>
          <ul className="divide-y divide-border">
            {rows.map((row) => {
              const active = row.review?.status === "queued" || row.review?.status === "running";
              const label = reviewActionLabel(row);
              return (
                <Row key={row.id}>
                  <RiskMark review={row.review} />
                  {/* basis: on a narrow window the rest drops to the next line instead of squeezing the title */}
                  <div className="min-w-0 flex-1 basis-52">
                    <RowLink href={`/code-reviews/${row.id}`}>{row.title}</RowLink>
                    {row.draft && <Badge className="ml-2">draft</Badge>}
                    {row.merged && <Badge tone="primary" className="ml-2">merged</Badge>}
                    {!row.merged && row.state === "closed" && <Badge className="ml-2">closed</Badge>}
                    <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Avatar name={row.author ?? "unknown"} className="h-4 w-4 text-[0.5rem]" />
                      <span className="truncate">
                        {row.author ?? "unknown"} · {row.repository} #{row.number} · {ago(row.updated_at)}
                      </span>
                    </p>
                  </div>
                  <RowStatus>
                    <ReviewBadge row={row} />
                  </RowStatus>
                  <RowAction quiet={label === "Re-run" && !active}>
                    <a
                      href={row.html_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Open ${row.repository} #${row.number} on GitHub`}
                      title="Open on GitHub"
                      className={buttonVariants({ variant: "ghost", size: "icon-sm", className: "max-sm:hidden" })}
                    >
                      <ExternalLink aria-hidden className="h-4 w-4" />
                    </a>
                    {canReview && !active && (
                      <Button
                        size="sm"
                        onClick={() => start.mutate({ row, force: label === "Re-run" })}
                        disabled={start.isPending && start.variables?.row.id === row.id}
                      >
                        {label}
                      </Button>
                    )}
                    {canReview && active && (
                      <Button
                        size="sm"
                        aria-label={`Cancel review of ${row.title}`}
                        onClick={() => cancel.mutate(row)}
                        disabled={cancel.isPending && cancel.variables?.id === row.id}
                      >
                        Cancel
                      </Button>
                    )}
                  </RowAction>
                </Row>
              );
            })}
          </ul>
          {list.hasNextPage && (
            <div className="border-t border-border p-3 text-center">
              <Button size="sm" onClick={() => list.fetchNextPage()} disabled={list.isFetchingNextPage}>
                {list.isFetchingNextPage ? "Loading…" : "Load more"}
              </Button>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
