"use client";

import { useQuery } from "@tanstack/react-query";
import { RefreshCw, X } from "lucide-react";

import { AnswerText } from "@/components/answer-text";
import { Card } from "@/components/ui/card";
import { CopyButton } from "@/components/ui/copy-button";
import { IconTile } from "@/components/ui/row";
import { SkeletonRows } from "@/components/ui/skeleton";
import { Slab } from "@/components/ui/slab";
import { ErrorState } from "@/components/ui/states";
import { ApiError, ciApi, type CiAnalysis, type CiRunRow } from "@/lib/api";
import { analysisToMarkdown } from "@/lib/ci-markdown";
import { accessToken } from "@/lib/supabase/token";

const NO_LINKS = () => null;
const TITLE = "text-[0.9375rem] font-semibold tracking-[-0.005em]";

function Unfinished({ data }: { data: CiAnalysis }) {
  if (data.status === "queued" || data.status === "running")
    return (
      <Card>
        <p className="px-4 pt-5 text-sm text-muted-foreground sm:px-6">
          {data.status === "queued" ? "Queued… waiting to start." : "Reading the logs…"}
          {data.error && <span className="block text-xs">{data.error}</span>}
        </p>
        <SkeletonRows label="The likely cause will appear here." rows={3} className="sm:px-2" />
      </Card>
    );
  return (
    <Card className="px-4 py-6 sm:px-6">
      {data.status === "cancelled" ? (
        <p className="text-sm text-muted-foreground">This analysis was cancelled.</p>
      ) : (
        <ErrorState>The analysis failed: {data.error ?? "unknown error"}</ErrorState>
      )}
    </Card>
  );
}

/** The likely cause, and under it the lines of the log it rests on. */
function Cause({ data }: { data: CiAnalysis }) {
  return (
    <Slab aria-label="Likely cause" className="p-5 sm:p-6 lg:p-7">
      <h2 className="text-sm font-medium text-muted-foreground">Likely cause</h2>
      <div className="mt-3 max-w-[60ch]">
        <AnswerText
          text={data.likely_cause || "The analysis names no cause."}
          linkFor={NO_LINKS}
          className="text-lg font-medium leading-snug tracking-[-0.01em] lg:text-xl lg:leading-snug"
        />
      </div>
      {data.evidence.length > 0 && (
        <>
          <h3 className="mt-6 text-xs text-muted-foreground">From the logs (checked against them)</h3>
          <ul className="mt-2 space-y-3">
            {data.evidence.map((e, i) => (
              <li key={`${e.job}-${i}`} className="overflow-clip rounded-md border border-border bg-foreground/[0.04]">
                <p className="border-b border-border px-4 py-2 text-xs text-muted-foreground">{e.job}</p>
                <pre className="overflow-x-auto whitespace-pre-wrap px-4 py-3 font-mono text-[0.8125rem] leading-relaxed wrap-anywhere">{e.quote}</pre>
              </li>
            ))}
          </ul>
        </>
      )}
    </Slab>
  );
}

export function CiPanel({ orgId, run }: { orgId: string; run: CiRunRow }) {
  const analysis = useQuery({
    queryKey: ["org", orgId, "ci-analysis", run.id],
    queryFn: async () => ciApi.get(await accessToken(), orgId, run.id),
    refetchInterval: (q) => {
      const status = q.state.data?.status;
      return status === "queued" || status === "running" ? 3000 : false;
    },
  });

  const data = analysis.data;
  if (analysis.isPending)
    return (
      <Card>
        <SkeletonRows label="Loading the analysis…" rows={4} className="sm:px-2" />
      </Card>
    );
  if (!data)
    return (
      <Card className="px-4 py-6 sm:px-6">
        {analysis.isError ? (
          <ErrorState onRetry={() => analysis.refetch()}>
            {analysis.error instanceof ApiError ? analysis.error.message : "Could not load the analysis."}
          </ErrorState>
        ) : (
          <p className="text-sm text-muted-foreground">No analysis yet.</p>
        )}
      </Card>
    );
  if (data.status !== "ready") return <Unfinished data={data} />;

  return (
    <>
      {data.stale && (
        <Card className="flex items-center gap-3 px-4 py-3 text-sm sm:px-6">
          <IconTile tone="warning" className="h-7 w-7">
            <RefreshCw className="h-3.5 w-3.5" />
          </IconTile>
          <p>This run changed after the analysis (it was probably re-run). Analyze it again to read the new logs.</p>
        </Card>
      )}
      <Cause data={data} />
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4 px-4 py-5 sm:px-6">
          <div className="min-w-0 max-w-[74ch] flex-1 basis-72">
            <h2 className={TITLE}>What happened</h2>
            <div className="mt-2">
              <AnswerText text={data.summary || "The analysis has no summary."} linkFor={NO_LINKS} />
            </div>
          </div>
          <CopyButton text={() => analysisToMarkdown(run, data)}>Copy as Markdown</CopyButton>
        </div>
        {data.suggested_fix && (
          <div className="border-t border-border px-4 py-5 sm:px-6">
            <h2 className={TITLE}>Suggested fix</h2>
            <div className="mt-2 max-w-[74ch]">
              <AnswerText text={data.suggested_fix} linkFor={NO_LINKS} />
            </div>
          </div>
        )}
        {data.failed_steps.length > 0 && (
          <div className="border-t border-border px-4 py-5 sm:px-6">
            <h2 className={TITLE}>Failed steps</h2>
            <ul className="mt-3 space-y-2.5 text-sm">
              {data.failed_steps.map((s, i) => (
                <li key={`${s.job}-${s.step ?? ""}-${i}`} className="flex items-center gap-3">
                  <IconTile tone="danger" className="h-6 w-6">
                    <X className="h-3.5 w-3.5" />
                  </IconTile>
                  <span className="min-w-0 wrap-anywhere">
                    {s.job}
                    {s.step && <span className="text-muted-foreground">: {s.step}</span>}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className="border-t border-border px-4 py-3 text-xs leading-relaxed text-muted-foreground sm:px-6">
          {data.notes && <span className="block">{data.notes}</span>}
          AI can be wrong: check the log before acting on this. Nothing is posted to GitHub and nothing is re-run.
          {data.model && ` · ${data.model}`}
        </p>
      </Card>
    </>
  );
}
