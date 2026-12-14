"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { PostBrief } from "@/components/code-reviews/post-brief";
import { SeverityBadge } from "@/components/review-panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { ApiError, reviewApi, type BriefFile, type MergeBrief } from "@/lib/api";
import { accessToken } from "@/lib/supabase/token";

const FIRST_SHOWN = 8;
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Where to look first in a pull request, and why. The order comes from fixed rules on the server,
 * and each file shows the facts that put it there. It never says a change is safe.
 */
export function MergeBriefCard({
  orgId,
  prId,
  version,
  canPost = false,
}: {
  orgId: string;
  prId: string;
  version: string;
  canPost?: boolean; // the person's role allows it; the repository's setting comes with the brief
}) {
  const brief = useQuery({
    queryKey: ["org", orgId, "pull-request", prId, "brief", version],
    queryFn: async () => reviewApi.brief(await accessToken(), orgId, prId),
    staleTime: 5 * 60_000, // each look is a GitHub request
    placeholderData: keepPreviousData,
  });
  return (
    <Card className="mb-4" role="region" aria-label="Merge brief">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="text-sm font-semibold">Merge brief</h2>
        {brief.data && (
          <span className="text-xs text-muted-foreground">{count(brief.data.files.length, "file")} changed</span>
        )}
      </div>
      <div className="px-4 py-3">
        {brief.isPending && <LoadingState>Reading the change…</LoadingState>}
        {brief.isError && (
          <ErrorState onRetry={() => brief.refetch()}>
            {brief.error instanceof ApiError ? brief.error.message : "Couldn’t prepare the merge brief."}
          </ErrorState>
        )}
        {brief.data && <Brief data={brief.data} />}
        {brief.data && ((canPost && brief.data.can_comment) || brief.data.comment_url) && (
          <PostBrief orgId={orgId} prId={prId} brief={canPost ? brief.data : { ...brief.data, can_comment: false }} />
        )}
      </div>
    </Card>
  );
}

function Brief({ data }: { data: MergeBrief }) {
  const [all, setAll] = useState(false);
  if (data.files.length === 0)
    return <p className="text-sm text-muted-foreground">GitHub lists no changed files for this pull request.</p>;
  const first = data.files.filter((f) => f.look_first);
  const rest = data.files.filter((f) => !f.look_first);
  const unknown = rest.filter((f) => f.state !== "known");
  const known = rest.filter((f) => f.state === "known");
  const shown = all ? first : first.slice(0, FIRST_SHOWN);
  return (
    <div className="space-y-3 text-sm">
      {first.length > 0 ? (
        <div>
          <h3 className="mb-1.5 font-medium">Look at these first</h3>
          <ol className="divide-y divide-border rounded-md border border-border">
            {shown.map((f) => (
              <li key={f.path} className="flex flex-wrap items-center gap-2 px-3 py-2">
                {f.worst && <SeverityBadge severity={f.worst} />}
                <span className="min-w-0 break-all font-mono text-[0.8rem] font-medium">{f.path}</span>
                <span className="text-xs text-muted-foreground sm:ml-auto">{reasons(f).join(" · ")}</span>
              </li>
            ))}
          </ol>
          {first.length > shown.length && (
            <Button size="sm" className="mt-2" onClick={() => setAll(true)}>
              Show {first.length - shown.length} more
            </Button>
          )}
        </div>
      ) : (
        <p>Nothing stands out by these rules. That isn’t a sign the change is safe: read it as you normally would.</p>
      )}
      <FileList title={`Also changed: ${count(known.length, "file")} with no findings and little reach`} files={known} />
      <FileList title={`Reach unknown: ${count(unknown.length, "file")} not in the import map`} files={unknown} />
      <ul className="space-y-1 text-xs text-muted-foreground">
        {notes(data).map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </div>
  );
}

/** The facts that put a file where it is. */
function reasons(f: BriefFile): string[] {
  const out: string[] = [];
  if (f.findings > 0) {
    const rest = f.serious > 0 && f.serious < f.findings ? ` (${f.serious} serious)` : "";
    out.push(`${count(f.findings, f.serious === f.findings ? "serious finding" : "finding")}${rest}`);
  }
  if (f.state !== "known") return out;
  if (f.total > 0) {
    out.push(`${count(f.total, "file")} ${f.total === 1 ? "depends" : "depend"} on it`);
    if (f.status === "removed") out.push("removed here");
    else if (!f.is_test) out.push(f.tests === 0 ? "no indexed test reaches it" : `${count(f.tests, "test")} ${f.tests === 1 ? "reaches" : "reach"} it`);
  }
  return out;
}

function FileList({ title, files }: { title: string; files: BriefFile[] }) {
  if (files.length === 0) return null;
  return (
    <details>
      <summary className="cursor-pointer text-muted-foreground">{title}</summary>
      <ul className="mt-1.5 space-y-1 pl-4">
        {files.map((f) => (
          <li key={f.path} className="flex flex-wrap items-center gap-2">
            <Badge>{f.status}</Badge>
            <span className="break-all font-mono text-xs">{f.path}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

const REVIEW_NOTE: Record<MergeBrief["review_status"], string | null> = {
  none: "No AI review yet, so this is based on imports alone.",
  queued: "The AI review is waiting to start; its findings will be added here.",
  running: "The AI review is running; its findings will be added here.",
  failed: "The last AI review failed, so this is based on imports alone.",
  cancelled: "The last AI review was cancelled, so this is based on imports alone.",
  ready: null,
};

function notes(data: MergeBrief): string[] {
  const out: string[] = [];
  const pending = REVIEW_NOTE[data.review_status];
  if (pending) out.push(pending);
  else {
    const at = data.reviewed_commit ? ` of commit ${data.reviewed_commit.slice(0, 7)}` : "";
    out.push(
      data.review_read_nothing
        ? `The AI review${at} had no file it could read.`
        : `AI review${at}: ${count(data.findings, "open finding")}, each checked against the changed lines.`,
    );
  }
  if (data.review_stale) out.push("The pull request changed after that review, so newer changes may have no findings yet.");
  if (data.unplaced_findings > 0)
    out.push(`${count(data.unplaced_findings, "finding is", "findings are")} about files this pull request no longer changes.`);
  out.push(
    data.indexed_commit
      ? `Reach comes from the default branch as last indexed at ${data.indexed_commit.slice(0, 7)}.`
      : "This repository has no finished index, so nothing is known about which files depend on these.",
  );
  if (!data.complete) out.push("This pull request has more files than could be read, so some are missing here.");
  return out;
}
