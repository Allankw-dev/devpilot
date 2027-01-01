"use client";

import { useQuery } from "@tanstack/react-query";
import { ChevronRight, ExternalLink } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { FilePath } from "@/components/file-path";
import { SeverityBadge } from "@/components/severity-badge";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { ApiError, reviewApi, type ChangedFile, type DiffLine, type Finding } from "@/lib/api";
import { openFindingsFor, placeFindings } from "@/lib/diff-findings";
import { diffAnchor, findingAnchor } from "@/lib/findings";
import { accessToken } from "@/lib/supabase/token";
import { cn } from "@/lib/utils";

const SECTION = "changed-files";
const MARK = { add: "+", del: "−", ctx: " " } as const;
const MARK_NAME = { add: "added", del: "removed", ctx: undefined } as const; // read out: color and +/− are not
const LINE_STYLE = { add: "bg-success/10", del: "bg-danger/10", ctx: "" } as const;

/**
 * The pull request's changed files with their diffs, read from GitHub when asked for (not on
 * every visit: each look is a GitHub request). Open findings are marked on the lines they are
 * about. Everything is rendered as text; credential-looking lines arrive already withheld.
 */
export function ChangedFiles({
  orgId,
  prId,
  findings,
  stale,
  lookAt,
}: {
  orgId: string;
  prId: string;
  findings: Finding[];
  stale: boolean;
  lookAt?: { finding: Finding }; // a new object each time someone asks to see a finding in the diff
}) {
  const [opened, setOpened] = useState(false);
  const open = opened || !!lookAt;
  const files = useQuery({
    queryKey: ["org", orgId, "pull-request", prId, "files"],
    queryFn: async () => reviewApi.files(await accessToken(), orgId, prId),
    enabled: open,
    staleTime: 5 * 60_000,
  });
  const answered = useRef<typeof lookAt>(undefined);
  const loaded = !!files.data;
  useEffect(() => {
    // Once per ask: reading the files again later must not move the page.
    if (!lookAt || answered.current === lookAt) return;
    const note = document.getElementById(diffAnchor(lookAt.finding.id));
    const file = note?.closest("details");
    if (file) file.open = true;
    if (loaded || files.isError) answered.current = lookAt;
    const place = note?.id ?? SECTION;
    window.location.hash = place; // marks the note (.landing-spot)
    // The hash alone doesn't move the page when it is already there. A note goes to the middle, with its code above it.
    document.getElementById(place)?.scrollIntoView({ block: note ? "center" : "start" });
  }, [lookAt, loaded, files.isError]);
  const list = files.data?.files ?? [];
  const added = list.reduce((n, f) => n + f.additions, 0);
  const removed = list.reduce((n, f) => n + f.deletions, 0);

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
        <h2 className="text-[0.9375rem] font-semibold tracking-[-0.005em]">
          Changed files
          {files.data && (
            <span className="ml-2 text-xs font-normal tracking-normal text-muted-foreground">
              {list.length} {list.length === 1 ? "file" : "files"} ·{" "}
              <span className="font-mono">
                +{added} −{removed}
              </span>
            </span>
          )}
        </h2>
        <div className="flex items-center gap-2">
          {files.data?.files_url && (
            <a
              href={files.data.files_url}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants({ size: "sm" })}
            >
              Open on GitHub
              <ExternalLink aria-hidden className="h-3.5 w-3.5" />
            </a>
          )}
          {!open && (
            <Button size="sm" onClick={() => setOpened(true)}>
              Show changed files
            </Button>
          )}
        </div>
      </div>

      {open && (
        <div className="border-t border-border">
          {files.isPending && <SkeletonRows label="Reading the changes from GitHub…" rows={4} className="sm:px-2" />}
          {files.isError && (
            <ErrorState className="px-4 py-4 sm:px-6" onRetry={() => files.refetch()}>
              {files.error instanceof ApiError ? files.error.message : "Couldn’t load the changed files."}
            </ErrorState>
          )}
          {files.data && (
            <div className="arrive space-y-3 p-3 sm:p-4">
              <Notes
                stale={stale}
                complete={files.data.complete}
                withheld={files.data.withheld_lines}
                empty={list.length === 0}
                missing={!!lookAt && !list.some((f) => f.path === lookAt.finding.file)}
              />
              {list.map((f) => (
                <FileDiff key={f.path} file={f} findings={findings} />
              ))}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function Notes({
  stale,
  complete,
  withheld,
  empty,
  missing,
}: {
  stale: boolean;
  complete: boolean;
  withheld: number;
  empty: boolean;
  missing: boolean; // the finding someone asked for is about a file that isn't listed
}) {
  const notes: string[] = [];
  if (empty) notes.push("GitHub lists no changed files for this pull request.");
  if (missing) notes.push("The file of that finding isn’t among the changes listed here.");
  if (stale) notes.push("The pull request changed after the review, so some findings may point at lines that have moved.");
  if (!complete) notes.push("This pull request has more files than are listed here. Open it on GitHub to see them all.");
  if (withheld > 0)
    notes.push(`${withheld} ${withheld === 1 ? "line looks" : "lines look"} like a credential and ${withheld === 1 ? "is" : "are"} hidden.`);
  if (notes.length === 0) return null;
  return (
    <ul className="space-y-1 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
      {notes.map((n) => (
        <li key={n}>{n}</li>
      ))}
    </ul>
  );
}

function FileDiff({ file, findings }: { file: ChangedFile; findings: Finding[] }) {
  const count = openFindingsFor(file.path, findings);
  const placed = placeFindings(file, findings);
  return (
    <details open={count > 0} className="opens overflow-clip rounded-md border border-border">
      <summary className="flex cursor-pointer flex-wrap items-center gap-x-2.5 gap-y-1 bg-foreground/[0.025] px-3 py-2.5 text-sm transition-colors hover:bg-foreground/5">
        <ChevronRight aria-hidden className="turns -mr-1 h-4 w-4 shrink-0 text-muted-foreground" />
        <FilePath path={file.path} />
        <Badge>{file.status}</Badge>
        {file.previous_path && <span className="font-mono text-xs text-muted-foreground">from {file.previous_path}</span>}
        {count > 0 && (
          <Badge tone="warning">
            {count} {count === 1 ? "finding" : "findings"}
          </Badge>
        )}
        <span className="flex items-center gap-2 font-mono text-xs text-muted-foreground sm:ml-auto">
          +{file.additions} −{file.deletions}
          <DiffStat additions={file.additions} deletions={file.deletions} />
        </span>
      </summary>

      {placed.elsewhere.length > 0 && (
        <ul className="space-y-1 border-t border-border px-3 py-2">
          {placed.elsewhere.map((f) => (
            <FindingNote key={f.id} finding={f} where={f.start_line > 0 ? `lines ${f.start_line}-${f.end_line}, not in this diff` : "whole file"} />
          ))}
        </ul>
      )}

      {!file.patch_available ? (
        <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
          No diff to show: the file is binary or too large. Open it on GitHub.
        </p>
      ) : file.omitted ? (
        <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
          Not shown: this pull request is too large to show in full. Open it on GitHub.
        </p>
      ) : (
        <div className="overflow-x-auto border-t border-border">
          <table className="w-full border-collapse font-mono text-xs">
            <tbody>
              {file.hunks.map((h, hi) => (
                <HunkRows key={hi} header={h.header} lines={h.lines} placed={placed} />
              ))}
            </tbody>
          </table>
          {file.truncated && (
            <p className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
              Only the first part of this file’s changes is shown. Open it on GitHub for the rest.
            </p>
          )}
        </div>
      )}
    </details>
  );
}

/** Five squares split between added and removed lines. Decorative: the numbers stand beside it. */
function DiffStat({ additions, deletions }: { additions: number; deletions: number }) {
  const all = additions + deletions;
  if (all === 0) return null;
  let added = Math.round((additions / all) * 5);
  if (additions > 0) added = Math.max(1, added);
  if (deletions > 0) added = Math.min(4, added);
  return (
    <span aria-hidden className="flex gap-0.5">
      {[0, 1, 2, 3, 4].map((i) => (
        <span key={i} className={cn("h-2 w-2 rounded-[2px]", i < added ? "bg-success" : "bg-danger")} />
      ))}
    </span>
  );
}

function HunkRows({ header, lines, placed }: { header: string; lines: DiffLine[]; placed: ReturnType<typeof placeFindings> }) {
  return (
    <>
      <tr className="bg-muted text-muted-foreground">
        <td colSpan={4} className="px-3 py-1">
          {header}
        </td>
      </tr>
      {lines.map((l, i) => {
        const marked = l.new_no !== null && placed.covering.has(l.new_no);
        const notes = l.new_no !== null ? placed.after.get(l.new_no) : undefined;
        return (
          <LineRows key={i} line={l} marked={marked} notes={notes} />
        );
      })}
    </>
  );
}

function LineRows({ line, marked, notes }: { line: DiffLine; marked: boolean; notes?: Finding[] }) {
  return (
    <>
      <tr className={cn(LINE_STYLE[line.kind], marked && "shadow-[inset_3px_0_0_hsl(var(--warning))]")}>
        <td className="w-12 select-none px-2 text-right text-muted-foreground" aria-label={line.old_no ? `old line ${line.old_no}` : undefined}>
          {line.old_no ?? ""}
        </td>
        <td className="w-12 select-none px-2 text-right text-muted-foreground" aria-label={line.new_no ? `new line ${line.new_no}` : undefined}>
          {line.new_no ?? ""}
        </td>
        <td className="w-4 select-none text-muted-foreground" aria-label={MARK_NAME[line.kind]}>
          {MARK[line.kind]}
        </td>
        <td className="whitespace-pre px-2 py-px">{line.text}</td>
      </tr>
      {notes && notes.length > 0 && (
        <tr>
          <td colSpan={4} className="px-3 py-2 font-sans">
            <ul className="space-y-1">
              {notes.map((f) => (
                <FindingNote key={f.id} finding={f} where={f.start_line === f.end_line ? `line ${f.start_line}` : `lines ${f.start_line}-${f.end_line}`} />
              ))}
            </ul>
          </td>
        </tr>
      )}
    </>
  );
}

function FindingNote({ finding, where }: { finding: Finding; where: string }) {
  return (
    <li
      id={diffAnchor(finding.id)}
      className="landing-spot sticky left-3 flex w-fit max-w-[min(42rem,calc(100vw-5rem))] flex-wrap items-center gap-x-2.5 gap-y-1 rounded-md border border-border bg-card px-3 py-2 text-xs shadow-panel"
    >
      <SeverityBadge severity={finding.severity} />
      <a href={`#${findingAnchor(finding.id)}`} className="rounded-sm font-medium text-foreground hover:underline">
        {finding.title}
      </a>
      <span className="text-muted-foreground">{where}</span>
    </li>
  );
}
