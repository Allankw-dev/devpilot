"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";

import { analysisActionLabel } from "@/components/ci-cd/ci-list";
import { RunStanding } from "@/components/ci-cd/run-standing";
import { CiPanel } from "@/components/ci-panel";
import { BackLink, PageHeader } from "@/components/page-header";
import { useWorkspace } from "@/components/shell/workspace-provider";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { ErrorState } from "@/components/ui/states";
import { WithAside } from "@/components/ui/with-aside";
import { ApiError, ciApi } from "@/lib/api";
import { ago } from "@/lib/format";
import { canWrite } from "@/lib/labels";
import { cancelErrorMessage } from "@/lib/cancel";
import { accessToken } from "@/lib/supabase/token";

export function CiPage({ runId }: { runId: string }) {
  const { org } = useWorkspace();
  const orgId = org?.id ?? "";
  const queryClient = useQueryClient();
  const canAnalyze = canWrite(org?.role);

  const run = useQuery({
    queryKey: ["org", orgId, "ci-run", runId],
    queryFn: async () => ciApi.run(await accessToken(), orgId, runId),
    enabled: !!org,
    refetchInterval: (q) =>
      q.state.data?.analysis?.status === "queued" || q.state.data?.analysis?.status === "running" ? 3000 : false,
  });
  const start = useMutation({
    mutationFn: async (force: boolean) => ciApi.start(await accessToken(), orgId, runId, force),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["org", orgId, "ci-run", runId] });
      void queryClient.invalidateQueries({ queryKey: ["org", orgId, "ci-analysis", runId] });
      void queryClient.invalidateQueries({ queryKey: ["org", orgId, "ci-runs"] });
    },
  });

  const cancel = useMutation({
    mutationFn: async () => ciApi.cancel(await accessToken(), orgId, runId),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ["org", orgId, "ci-run", runId] });
      void queryClient.invalidateQueries({ queryKey: ["org", orgId, "ci-analysis", runId] });
      void queryClient.invalidateQueries({ queryKey: ["org", orgId, "ci-runs"] });
    },
  });
  const cancelMessage = cancel.isError ? cancelErrorMessage(cancel.error) : null;

  const back = <BackLink href="/ci-cd">CI/CD</BackLink>;

  if (!org || run.isPending) return <PageSkeleton label="Loading run…" />;
  if (run.isError || !run.data) {
    const notFound = run.error instanceof ApiError && run.error.status === 404;
    return (
      <>
        <div>{back}</div>
        <ErrorState>{notFound ? "Run not found in this workspace." : "Couldn’t load this run."}</ErrorState>
        {!notFound && (
          <Button size="sm" className="mt-2" onClick={() => run.refetch()}>
            Try again
          </Button>
        )}
      </>
    );
  }

  const row = run.data;
  const a = row.analysis;
  const active = a?.status === "queued" || a?.status === "running";
  const label = analysisActionLabel(row);
  return (
    <>
      <div>{back}</div>
      <PageHeader
        title={`${row.name ?? "Workflow"} #${row.run_number ?? "?"}`}
        description={`${row.repository} · ${row.branch ?? "unknown branch"} · ${row.event ?? "unknown event"} · updated ${ago(row.updated_at)}`}
        actions={
          <>
            {row.html_url && (
              <a
                href={row.html_url}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonVariants()}
              >
                Open on GitHub
                <ExternalLink aria-hidden className="h-3.5 w-3.5" />
              </a>
            )}
            {canAnalyze && row.analyzable && (
              <>
                <Button variant={label === "Re-run" ? "outline" : "primary"} disabled={active || start.isPending} onClick={() => start.mutate(label === "Re-run")}>
                  {active ? "Analyzing…" : label}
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
        <ErrorState className="mb-3">{start.error instanceof ApiError ? start.error.message : "Could not start the analysis."}</ErrorState>
      )}
      {cancelMessage && <ErrorState className="mb-3">{cancelMessage}</ErrorState>}
      <WithAside label="How the run ended" aside={<RunStanding run={row} />}>
        {row.analyzable && a ? (
          <CiPanel orgId={orgId} run={row} />
        ) : (
          <Card>
            <h2 className="border-b border-border px-4 py-4 text-[0.9375rem] font-semibold tracking-[-0.005em] sm:px-6">AI analysis</h2>
            <p className="px-4 py-6 text-sm text-muted-foreground sm:px-6">
              {!row.analyzable
                ? "Only finished runs that failed or timed out can be analyzed."
                : `This run has not been analyzed. ${canAnalyze ? "Click Analyze to start. It reads the job logs and uses AI tokens." : "Ask a member to start an analysis."}`}
            </p>
          </Card>
        )}
      </WithAside>
    </>
  );
}
