"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, FileCheck, FileDiff, FileText, RefreshCw } from "lucide-react";
import { useState } from "react";

import { AnswerText } from "@/components/answer-text";
import { FilePath } from "@/components/file-path";
import { SeverityBadge } from "@/components/severity-badge";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { IconTile } from "@/components/ui/row";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { ApiError, reviewApi, type Finding, type PullRequestRow, type Review } from "@/lib/api";
import { bySeverity, findingAnchor, findingPlace, openFindings } from "@/lib/findings";
import { findingLink, reviewToMarkdown } from "@/lib/review-markdown";
import { accessToken } from "@/lib/supabase/token";
import { cn } from "@/lib/utils";

const NO_LINKS = () => null;

function FindingItem({
  finding,
  link,
  canEdit,
  busy,
  onToggle,
  onShowInDiff,
}: {
  finding: Finding;
  link: string | null; // null: the example's code is on no server
  canEdit: boolean;
  busy: boolean;
  onToggle: () => void;
  onShowInDiff?: () => void;
}) {
  const dismissed = finding.status === "dismissed";
  const hasLines = finding.start_line > 0;
  return (
    <li
      id={findingAnchor(finding.id)}
      aria-busy={busy}
      className={cn("landing-spot px-4 py-5 transition-opacity sm:px-6", (dismissed || busy) && "opacity-60")}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <SeverityBadge severity={finding.severity} />
        <span>
          {finding.category.replace("_", " ")} · {finding.confidence} confidence
          {finding.origin === "scan" && " · found by the credential scanner"}
          {dismissed && " · dismissed"}
        </span>
      </div>
      <h3 className="mt-2.5 text-[1.0625rem] font-semibold leading-snug tracking-[-0.005em]">{finding.title}</h3>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
        {link ? (
          <a href={link} target="_blank" rel="noopener noreferrer" className="group/place inline-flex min-w-0 items-center gap-1.5 hover:underline">
            <FilePath path={findingPlace(finding)} />
            <ExternalLink aria-hidden className="h-3 w-3 shrink-0 text-muted-foreground group-hover/place:text-foreground" />
            <span className="sr-only">on GitHub</span>
          </a>
        ) : (
          <FilePath path={findingPlace(finding)} />
        )}
        {/* The file and lines of every finding are checked against the real diff before it is stored. */}
        <span className={cn("inline-flex items-center gap-1 text-xs", hasLines ? "text-success" : "text-muted-foreground")}>
          {hasLines ? <FileCheck aria-hidden className="h-3.5 w-3.5" /> : <FileText aria-hidden className="h-3.5 w-3.5" />}
          {hasLines ? "Location checked against the diff" : "About the whole file"}
        </span>
      </div>
      <div className="mt-3 max-w-[74ch]">
        <AnswerText text={finding.explanation} linkFor={NO_LINKS} />
      </div>
      {finding.suggestion && (
        <div className="mt-4 max-w-[78ch] rounded-md bg-muted/70 px-4 py-3">
          <p className="mb-1 text-xs font-medium text-muted-foreground">Suggestion</p>
          <AnswerText text={finding.suggestion} linkFor={NO_LINKS} />
        </div>
      )}
      {(canEdit || onShowInDiff) && (
        <div className="mt-4 flex flex-wrap gap-2">
          {onShowInDiff && !dismissed && (
            <Button size="sm" onClick={onShowInDiff}>
              <FileDiff aria-hidden className="h-3.5 w-3.5" />
              See it in the diff
            </Button>
          )}
          {canEdit && (
            <Button size="sm" variant={dismissed ? "outline" : "ghost"} onClick={onToggle} disabled={busy}>
              {dismissed ? "Restore" : "Dismiss"}
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

/** The reason there is no review to show yet, or null when it is finished. */
function Unfinished({ data }: { data: Review }) {
  if (data.status === "queued" || data.status === "running")
    return (
      <>
        <p className="px-4 pt-4 text-sm text-muted-foreground sm:px-6">
          {data.status === "queued" ? "Queued… waiting to start." : "Reviewing the changes…"}
          {data.error && <span className="block text-xs">{data.error}</span>}
        </p>
        <SkeletonRows label="The findings will appear here." rows={3} className="sm:px-2" />
      </>
    );
  if (data.status === "cancelled") return <p className="px-4 py-6 text-sm text-muted-foreground sm:px-6">This review was cancelled.</p>;
  return <ErrorState className="px-4 py-6 sm:px-6">The review failed: {data.error ?? "unknown error"}</ErrorState>;
}

function nothingShown(data: Review): string {
  if (data.findings.length > 0) return "No open findings.";
  return data.files_reviewed === 0
    ? "No file here could be reviewed, so this says nothing about whether the change is safe."
    : "No problems found in the code that was reviewed. That isn’t a sign the change is safe.";
}

export function ReviewPanel({
  orgId,
  row,
  canEdit,
  onShowInDiff,
}: {
  orgId: string;
  row: PullRequestRow;
  canEdit: boolean;
  onShowInDiff?: (finding: Finding) => void;
}) {
  const queryClient = useQueryClient();
  const [showDismissed, setShowDismissed] = useState(false);
  const key = ["org", orgId, "review", row.id];

  const review = useQuery({
    queryKey: key,
    queryFn: async () => reviewApi.get(await accessToken(), orgId, row.id),
    refetchInterval: (q) => {
      const status = q.state.data?.status;
      return status === "queued" || status === "running" ? 3000 : false;
    },
  });
  const toggle = useMutation({
    mutationFn: async (f: Finding) =>
      reviewApi.setFinding(await accessToken(), orgId, f.id, f.status === "open" ? "dismissed" : "open"),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: key }),
        // Exact: its diff and impact, kept under longer keys, don't change with a finding and cost GitHub requests.
        queryClient.invalidateQueries({ queryKey: ["org", orgId, "pull-request", row.id], exact: true }),
        queryClient.invalidateQueries({ queryKey: ["org", orgId, "pull-requests"] }),
      ]),
  });

  const data = review.data;
  if (review.isPending) return <SkeletonRows label="Loading the review…" rows={3} className="sm:px-2" />;
  if (!data && !review.isError) return <p className="px-4 py-6 text-sm text-muted-foreground sm:px-6">No review yet.</p>;
  if (!data)
    return (
      <ErrorState className="px-4 py-6 sm:px-6" onRetry={() => review.refetch()}>
        {review.error instanceof ApiError ? review.error.message : "Could not load the review."}
      </ErrorState>
    );
  if (data.status !== "ready") return <Unfinished data={data} />;

  const open = openFindings(data.findings);
  const dismissedCount = data.findings.length - open.length;
  const shown = bySeverity(showDismissed ? data.findings : open);
  // What was just dismissed, as long as it still is, so one press brings it back.
  const undo = toggle.isSuccess ? data.findings.find((f) => f.id === toggle.variables.id && f.status === "dismissed") : undefined;

  return (
    <>
      {data.stale && (
        <div className="mx-4 mt-4 flex items-center gap-3 rounded-md bg-muted px-3 py-2.5 text-sm sm:mx-6">
          <IconTile tone="warning" className="h-7 w-7">
            <RefreshCw className="h-3.5 w-3.5" />
          </IconTile>
          <p>This pull request changed after the review. Review it again to include the new changes.</p>
        </div>
      )}
      <div className="flex flex-wrap items-start justify-between gap-4 px-4 py-5 sm:px-6">
        <div className="min-w-0 max-w-[74ch] flex-1 basis-72">
          {data.risk === null && <p className="mb-2 text-sm font-semibold">Not reviewed</p>}
          {data.summary && <AnswerText text={data.summary} linkFor={NO_LINKS} />}
        </div>
        <CopyButton text={() => reviewToMarkdown(row, data)}>Copy as Markdown</CopyButton>
      </div>

      {shown.length === 0 ? (
        <p className="border-t border-border px-4 py-5 text-sm text-muted-foreground sm:px-6">{nothingShown(data)}</p>
      ) : (
        <ul className="divide-y divide-border border-t border-border">
          {shown.map((f) => (
            <FindingItem
              key={f.id}
              finding={f}
              link={findingLink(row, data, f.file, f.start_line, f.end_line)}
              canEdit={canEdit}
              busy={toggle.isPending && toggle.variables.id === f.id}
              onToggle={() => toggle.mutate(f)}
              onShowInDiff={onShowInDiff && (() => onShowInDiff(f))}
            />
          ))}
        </ul>
      )}

      {(dismissedCount > 0 || toggle.isError) && (
        <div className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-3 text-sm sm:px-6">
          {dismissedCount > 0 && (
            <Button size="sm" variant="ghost" className="-ml-3" onClick={() => setShowDismissed((v) => !v)}>
              {showDismissed ? "Hide dismissed" : `Show ${dismissedCount} dismissed`}
            </Button>
          )}
          {undo && (
            <p role="status" className="arrive flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground">
              Dismissed “{undo.title}”.
              <button type="button" className="rounded-sm font-medium text-primary hover:underline" onClick={() => toggle.mutate(undo)}>
                Undo
              </button>
            </p>
          )}
          {toggle.isError && <ErrorState className="text-xs">Could not update the finding.</ErrorState>}
        </div>
      )}

      <p className="border-t border-border px-4 py-3 text-xs leading-relaxed text-muted-foreground sm:px-6">
        {data.notes} {data.model && `· ${data.model}`} · {data.input_tokens + data.output_tokens} tokens ·
        Not posted to GitHub: copy it if you want to share it. AI can be wrong, so check each finding.
      </p>
    </>
  );
}
