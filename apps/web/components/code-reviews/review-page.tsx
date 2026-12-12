"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";

import { ChangedFiles } from "@/components/code-reviews/changed-files";
import { Impact } from "@/components/code-reviews/impact";
import { MergeBriefCard } from "@/components/code-reviews/merge-brief";
import { reviewActionLabel } from "@/components/code-reviews/review-list";
import { PageHeader } from "@/components/page-header";
import { cancelErrorMessage } from "@/lib/cancel";
import { ReviewBadge } from "@/components/review-badge";
import { ReviewPanel } from "@/components/review-panel";
import { useWorkspace } from "@/components/shell/workspace-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { ApiError, reviewApi } from "@/lib/api";
import { ago } from "@/lib/format";
import { canWrite } from "@/lib/labels";
import { accessToken } from "@/lib/supabase/token";

export function ReviewPage({ prId }: { prId: string }) {
  const { org } = useWorkspace();
  const orgId = org?.id ?? "";
  const queryClient = useQueryClient();
  const canReview = canWrite(org?.role);

  const pr = useQuery({
    queryKey: ["org", orgId, "pull-request", prId],
    queryFn: async () => reviewApi.pull(await accessToken(), orgId, prId),
    enabled: !!org,
    refetchInterval: (q) =>
      q.state.data?.review?.status === "queued" || q.state.data?.review?.status === "running" ? 3000 : false,
  });
  const start = useMutation({
    mutationFn: async (force: boolean) => reviewApi.start(await accessToken(), orgId, prId, force),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["org", orgId, "pull-request", prId] });
      void queryClient.invalidateQueries({ queryKey: ["org", orgId, "pull-requests"] });
    },
  });

  const cancel = useMutation({
    mutationFn: async () => reviewApi.cancel(await accessToken(), orgId, prId),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["org", orgId, "pull-request", prId] });
      void queryClient.invalidateQueries({ queryKey: ["org", orgId, "review", prId] });
      void queryClient.invalidateQueries({ queryKey: ["org", orgId, "pull-requests"] });
    },
  });
  const cancelMessage = cancel.isError ? cancelErrorMessage(cancel.error) : null;
  // The same query (and cache entry) as the review panel's, so the findings are fetched once.
  const review = useQuery({
    queryKey: ["org", orgId, "review", prId],
    queryFn: async () => reviewApi.get(await accessToken(), orgId, prId),
    enabled: !!org && !!pr.data?.review,
  });

  const back = (
    <Link href="/code-reviews" className="mb-4 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeft className="h-4 w-4" aria-hidden /> Code reviews
    </Link>
  );

  if (pr.isPending) return <LoadingState>Loading pull request…</LoadingState>;
  if (pr.isError || !pr.data) {
    const notFound = pr.error instanceof ApiError && pr.error.status === 404;
    return (
      <>
        {back}
        <ErrorState>{notFound ? "Pull request not found in this workspace." : "Couldn’t load this pull request."}</ErrorState>
        {!notFound && (
          <Button size="sm" className="mt-2" onClick={() => pr.refetch()}>
            Try again
          </Button>
        )}
      </>
    );
  }

  const row = pr.data;
  const active = row.review?.status === "queued" || row.review?.status === "running";
  const label = reviewActionLabel(row);
  return (
    <>
      {back}
      <PageHeader
        title={row.title}
        description={`${row.repository} #${row.number} · ${row.author ?? "unknown"} · updated ${ago(row.updated_at)}`}
        actions={
          <>
            {row.draft && <Badge>draft</Badge>}
            {row.merged && <Badge tone="primary">merged</Badge>}
            {!row.merged && row.state === "closed" && <Badge>closed</Badge>}
            <a
              href={row.html_url}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-md border border-border px-3 py-1.5 text-xs hover:bg-muted"
            >
              Open on GitHub
            </a>
            {canReview && (
              <>
                <Button size="sm" variant={label === "Re-run" ? "outline" : "primary"} disabled={active || start.isPending} onClick={() => start.mutate(label === "Re-run")}>
                  {active ? "Reviewing…" : label}
                </Button>
                {active && (
                  <Button size="sm" onClick={() => cancel.mutate()} disabled={cancel.isPending}>
                    Cancel
                  </Button>
                )}
              </>
            )}
          </>
        }
      />
      {start.isError && (
        <ErrorState className="mb-3">{start.error instanceof ApiError ? start.error.message : "Could not start the review."}</ErrorState>
      )}
      {cancelMessage && <ErrorState className="mb-3">{cancelMessage}</ErrorState>}
      {/* Read again when the review moves on or a finding is dismissed. */}
      <MergeBriefCard
        orgId={orgId}
        prId={prId}
        canPost={canReview}
        version={row.review ? `${row.review.id}:${row.review.status}:${row.review.open_findings}` : "none"}
      />
      <Card>
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
          <h2 className="text-sm font-semibold">AI review</h2>
          <ReviewBadge row={row} />
        </div>
        {row.review ? (
          <ReviewPanel orgId={orgId} row={row} canEdit={canReview} />
        ) : (
          <p className="px-4 py-6 text-sm text-muted-foreground">
            This pull request has not been reviewed.
            {canReview ? " Click Review to start. It uses AI tokens." : " Ask a member to start a review."}
          </p>
        )}
      </Card>
      <Impact orgId={orgId} prId={prId} />
      <ChangedFiles
        orgId={orgId}
        prId={prId}
        findings={review.data?.findings ?? []}
        stale={review.data?.stale ?? false}
      />
    </>
  );
}
