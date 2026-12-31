"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { useState } from "react";

import { PostBrief } from "@/components/code-reviews/post-brief";
import { Reach } from "@/components/code-reviews/reach";
import { FilePath } from "@/components/file-path";
import { SeverityBadge } from "@/components/severity-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Slab } from "@/components/ui/slab";
import { ErrorState } from "@/components/ui/states";
import { ApiError, reviewApi, type BriefFile, type Finding, type MergeBrief } from "@/lib/api";
import { bySeverity, findingAnchor, openFindings } from "@/lib/findings";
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
  findings = [],
}: {
  orgId: string;
  prId: string;
  version: string;
  canPost?: boolean; // the person's role allows it; the repository's setting comes with the brief
  findings?: Finding[]; // the review's, so a file can lead to its most serious one
}) {
  const brief = useQuery({
    queryKey: ["org", orgId, "pull-request", prId, "brief", version],
    queryFn: async () => reviewApi.brief(await accessToken(), orgId, prId),
    staleTime: 5 * 60_000, // each look is a GitHub request
    placeholderData: keepPreviousData,
  });
  return (
    <Slab role="region" aria-label="Merge brief" className="p-5 sm:p-6 lg:p-7">
      <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-medium text-muted-foreground">Merge brief</h2>
        {brief.data && (
          <span className="text-xs text-muted-foreground">{count(brief.data.files.length, "file")} changed</span>
        )}
      </div>
      <div>
        {brief.isPending && <BriefLoading />}
        {brief.isError && (
          <ErrorState onRetry={() => brief.refetch()}>
            {brief.error instanceof ApiError ? brief.error.message : "Couldn’t prepare the merge brief."}
          </ErrorState>
        )}
        {brief.data && <Brief data={brief.data} findings={findings} />}
        {brief.data && ((canPost && brief.data.can_comment) || brief.data.comment_url) && (
          <PostBrief orgId={orgId} prId={prId} brief={canPost ? brief.data : { ...brief.data, can_comment: false }} />
        )}
      </div>
    </Slab>
  );
}

function BriefLoading() {
  return (
    <div role="status" className="space-y-5">
      <span className="sr-only">Reading the change…</span>
      <Skeleton className="h-6 w-52" />
      {["w-3/5", "w-2/5", "w-1/2"].map((width) => (
        <div key={width} className="flex items-center gap-4">
          <Skeleton className="h-7 w-7 shrink-0" />
          <Skeleton className={`h-3.5 ${width}`} />
        </div>
      ))}
    </div>
  );
}

function Brief({ data, findings }: { data: MergeBrief; findings: Finding[] }) {
  const [all, setAll] = useState(false);
  if (data.files.length === 0)
    return <p className="text-sm text-muted-foreground">GitHub lists no changed files for this pull request.</p>;
  const first = data.files.filter((f) => f.look_first);
  const rest = data.files.filter((f) => !f.look_first);
  const unknown = rest.filter((f) => f.state !== "known");
  const known = rest.filter((f) => f.state === "known");
  const shown = all ? first : first.slice(0, FIRST_SHOWN);
  const open = bySeverity(openFindings(findings));
  return (
    <div className="space-y-4 text-sm">
      {first.length > 0 ? (
        <div>
          <h3 className="mb-2 text-xl font-medium tracking-[-0.01em] lg:text-2xl">Look at these first</h3>
          <ol className="divide-y divide-border">
            {shown.map((f, i) => (
              <BriefRow key={f.path} file={f} place={i + 1} finding={open.find((o) => o.file === f.path)} />
            ))}
          </ol>
          {first.length > shown.length && (
            <Button size="sm" className="mt-3" onClick={() => setAll(true)}>
              Show {first.length - shown.length} more
            </Button>
          )}
        </div>
      ) : (
        <div>
          <h3 className="text-xl font-medium tracking-[-0.01em] lg:text-2xl">Nothing stands out by these rules</h3>
          <p className="mt-2 text-muted-foreground">That isn’t a sign the change is safe: read it as you normally would.</p>
        </div>
      )}
      <div className="space-y-1">
        <FileList title={`Also changed: ${count(known.length, "file")} with no findings and little reach`} files={known} />
        <FileList title={`Reach unknown: ${count(unknown.length, "file")} not in the import map`} files={unknown} />
      </div>
      <ul className="space-y-1 border-t border-border pt-4 text-xs leading-relaxed text-muted-foreground">
        {notes(data).map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </div>
  );
}

/** One step of the reading order: the file, what puts it here, and a tick for every file that depends on it. */
function BriefRow({ file, place, finding }: { file: BriefFile; place: number; finding?: Finding }) {
  const found = findingWords(file);
  return (
    <li className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-4 gap-y-2 py-3.5 lg:grid-cols-[1.75rem_minmax(0,1fr)_13.25rem]">
      <span aria-hidden className="figure flex h-7 w-7 items-center justify-center rounded-md bg-foreground/8 text-xs font-medium">
        {place}
      </span>
      <div className="min-w-0 self-center">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <FilePath path={file.path} className="text-sm" />
          {file.worst && <SeverityBadge severity={file.worst} className="order-last" />}
        </div>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          {found &&
            (finding ? (
              <a href={`#${findingAnchor(finding.id)}`} className="rounded-sm font-medium text-primary hover:underline">
                {found}
              </a>
            ) : (
              found
            ))}
          {found && reach(file).length > 0 && " · "}
          {reach(file).join(" · ")}
        </p>
      </div>
      {file.state === "known" && file.total > 0 && (
        <span className="col-start-2 self-center lg:col-start-3">
          <Reach total={file.total} tests={file.is_test ? 0 : file.tests} />
        </span>
      )}
    </li>
  );
}

function findingWords(f: BriefFile): string | null {
  if (f.findings === 0) return null;
  const rest = f.serious > 0 && f.serious < f.findings ? ` (${f.serious} serious)` : "";
  return `${count(f.findings, f.serious === f.findings ? "serious finding" : "finding")}${rest}`;
}

/** What is known about the files that depend on this one. */
function reach(f: BriefFile): string[] {
  const out: string[] = [];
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
    <details className="opens">
      <summary className="-ml-1 flex cursor-pointer items-center gap-1.5 rounded-sm px-1 py-1 text-muted-foreground hover:text-foreground">
        <ChevronRight aria-hidden className="turns h-4 w-4 shrink-0" />
        {title}
      </summary>
      <ul className="mb-2 mt-1 space-y-1.5 pl-6">
        {files.map((f) => (
          <li key={f.path} className="flex items-center gap-2.5">
            <Badge>{f.status}</Badge>
            <FilePath path={f.path} className="text-xs" />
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
  if (data.files.some((f) => f.look_first && f.state === "known" && f.total > 0))
    out.push("Each tick is a file that depends on the changed one; the tall ones are tests.");
  if (!data.complete) out.push("This pull request has more files than could be read, so some are missing here.");
  return out;
}
