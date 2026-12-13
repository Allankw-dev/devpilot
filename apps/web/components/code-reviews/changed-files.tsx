"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { SeverityBadge } from "@/components/review-panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { ApiError, reviewApi, type ChangedFile, type DiffLine, type Finding } from "@/lib/api";
import { openFindingsFor, placeFindings } from "@/lib/diff-findings";
import { accessToken } from "@/lib/supabase/token";
import { cn } from "@/lib/utils";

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
}: {
  orgId: string;
  prId: string;
  findings: Finding[];
  stale: boolean;
}) {
  const [open, setOpen] = useState(false);
  const files = useQuery({
    queryKey: ["org", orgId, "pull-request", prId, "files"],
    queryFn: async () => reviewApi.files(await accessToken(), orgId, prId),
    enabled: open,
    staleTime: 5 * 60_000,
  });
  const list = files.data?.files ?? [];
  const added = list.reduce((n, f) => n + f.additions, 0);
  const removed = list.reduce((n, f) => n + f.deletions, 0);

  return (
    <Card className="mt-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <h2 className="text-sm font-semibold">
          Changed files
          {files.data && (
            <span className="ml-2 font-normal text-muted-foreground">
              {list.length} {list.length === 1 ? "file" : "files"} ·{" "}
              <span className="font-mono">
                +{added} −{removed}
              </span>
            </span>
          )}
        </h2>
        <div className="flex items-center gap-2">
          {files.data && (
            <a
              href={files.data.files_url}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-md border border-border px-3 py-1.5 text-xs hover:bg-muted"
            >
              Open on GitHub
            </a>
          )}
          {!open && (
            <Button size="sm" onClick={() => setOpen(true)}>
              Show changed files
            </Button>
          )}
        </div>
      </div>

      {open && (
        <div className="px-4 py-3">
          {files.isPending && <LoadingState>Reading the changes from GitHub…</LoadingState>}
          {files.isError && (
            <ErrorState onRetry={() => files.refetch()}>
              {files.error instanceof ApiError ? files.error.message : "Couldn’t load the changed files."}
            </ErrorState>
          )}
          {files.data && (
            <div className="space-y-3">
              <Notes
                stale={stale}
                complete={files.data.complete}
                withheld={files.data.withheld_lines}
                empty={list.length === 0}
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

function Notes({ stale, complete, withheld, empty }: { stale: boolean; complete: boolean; withheld: number; empty: boolean }) {
  const notes: string[] = [];
  if (empty) notes.push("GitHub lists no changed files for this pull request.");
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
    <details open={count > 0} className="rounded-md border border-border">
      <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-3 py-2 text-sm">
        <Badge>{file.status}</Badge>
        <span className="font-mono text-[0.8rem] font-medium">{file.path}</span>
        {file.previous_path && <span className="font-mono text-xs text-muted-foreground">from {file.previous_path}</span>}
        <span className="font-mono text-xs text-muted-foreground">
          +{file.additions} −{file.deletions}
        </span>
        {count > 0 && (
          <span className="text-xs font-medium text-warning">
            {count} {count === 1 ? "finding" : "findings"}
          </span>
        )}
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
    <li className="flex flex-wrap items-center gap-2 text-xs">
      <SeverityBadge severity={finding.severity} />
      <span className="font-medium text-foreground">{finding.title}</span>
      <span className="text-muted-foreground">{where}</span>
    </li>
  );
}
