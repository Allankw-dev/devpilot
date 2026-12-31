"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { useState } from "react";

import { ChangedFiles } from "@/components/code-reviews/changed-files";
import { Impact } from "@/components/code-reviews/impact";
import { MergeBriefCard } from "@/components/code-reviews/merge-brief";
import { reviewActionLabel } from "@/components/code-reviews/review-list";
import { ReviewStanding, SECTIONS } from "@/components/code-reviews/review-standing";
import { BackLink, PageHeader } from "@/components/page-header";
import { cancelErrorMessage } from "@/lib/cancel";
import { ReviewPanel } from "@/components/review-panel";
import { useWorkspace } from "@/components/shell/workspace-provider";
import { Avatar } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { ErrorState } from "@/components/ui/states";
import { WithAside } from "@/components/ui/with-aside";
import { ApiError, type Finding, reviewApi } from "@/lib/api";
import { ago } from "@/lib/format";
import { canWrite } from "@/lib/labels";
import { accessToken } from "@/lib/supabase/token";

export function ReviewPage({ prId }: { prId: string }) {
  const { org } = useWorkspace();
  const orgId = org?.id ?? "";
  const queryClient = useQueryClient();
  const canReview = canWrite(org?.role);
  const [lookAt, setLookAt] = useState<{ finding: Finding }>();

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

  const back = <BackLink href="/code-reviews">Code reviews</BackLink>;

  if (pr.isPending) return <PageSkeleton label="Loading pull request…" />;
  if (pr.isError || !pr.data) {
    const notFound = pr.error instanceof ApiError && pr.error.status === 404;
    return (
      <>
        <div>{back}</div>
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
      <div>{back}</div>
      <PageHeader
        title={row.title}
        description={
          <p className="flex items-center gap-2">
            {row.author && <Avatar name={row.author} />}
            <span className="min-w-0">{`${row.repository} #${row.number} · ${row.author ?? "unknown"} · updated ${ago(row.updated_at)}`}</span>
          </p>
        }
        actions={
          <>
            {row.draft && <Badge>draft</Badge>}
            {row.merged && <Badge tone="primary">merged</Badge>}
            {!row.merged && row.state === "closed" && <Badge>closed</Badge>}
            <a
              href={row.html_url}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants()}
            >
              Open on GitHub
              <ExternalLink aria-hidden className="h-3.5 w-3.5" />
            </a>
            {canReview && (
              <>
                <Button variant={label === "Re-run" ? "outline" : "primary"} disabled={active || start.isPending} onClick={() => start.mutate(label === "Re-run")}>
                  {active ? "Reviewing…" : label}
                </Button>
                {active && (
                  <Button onClick={() => cancel.mutate()} disabled={cancel.isPending}>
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
      <WithAside label="How the review stands" aside={<ReviewStanding row={row} review={review.data ?? undefined} />}>
        <div id={SECTIONS.brief} className="scroll-mt-22">
          {/* Read again when the review moves on or a finding is dismissed. */}
          <MergeBriefCard
            orgId={orgId}
            prId={prId}
            canPost={canReview}
            version={row.review ? `${row.review.id}:${row.review.status}:${row.review.open_findings}` : "none"}
            findings={review.data?.findings}
          />
        </div>
        <Card id={SECTIONS.review} className="scroll-mt-22">
          <h2 className="border-b border-border px-4 py-4 text-[0.9375rem] font-semibold tracking-[-0.005em] sm:px-6">AI review</h2>
          {row.review ? (
            <ReviewPanel orgId={orgId} row={row} canEdit={canReview} onShowInDiff={(finding) => setLookAt({ finding })} />
          ) : (
            <p className="px-4 py-6 text-sm text-muted-foreground sm:px-6">
              This pull request has not been reviewed.
              {canReview ? " Click Review to start. It uses AI tokens." : " Ask a member to start a review."}
            </p>
          )}
        </Card>
        <div id={SECTIONS.impact} className="scroll-mt-22">
          <Impact orgId={orgId} prId={prId} />
        </div>
        <div id={SECTIONS.files} className="scroll-mt-22">
          <ChangedFiles
            orgId={orgId}
            prId={prId}
            findings={review.data?.findings ?? []}
            stale={review.data?.stale ?? false}
            lookAt={lookAt}
          />
        </div>
      </WithAside>
    </>
  );
}
