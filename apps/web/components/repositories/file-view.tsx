"use client";

import { useMutation, useQuery, type UseMutationResult } from "@tanstack/react-query";
import { ExternalLink, Waypoints } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { DocDraftView } from "@/components/repositories/doc-draft";
import { TestDraftView } from "@/components/repositories/test-draft";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { ApiError, docDraftApi, repoApi, testDraftApi, type Repo, type RepoFile, type TreeEntry } from "@/lib/api";
import { config } from "@/lib/config";
import { canDraftDocs } from "@/lib/doc-draft";
import { formatSize } from "@/lib/file-tree";
import { dependenciesHref } from "@/lib/graph";
import { accessToken } from "@/lib/supabase/token";
import { canDraftTests } from "@/lib/test-draft";
import { cn } from "@/lib/utils";

const WITHHELD = "[line withheld: looked like a credential]";
export const STALE = 5 * 60_000;
const MAPPED_LANGUAGES = new Set(["python", "javascript", "typescript"]);

const NOT_SHOWN: Record<NonNullable<RepoFile["not_shown"]>, string> = {
  secret_file: `This file’s name says it usually holds credentials, so ${config.productName} never reads or shows it.`,
  binary: "This is a binary file, so there is no text to show.",
  too_large: "This file is too large to show here.",
};

/** One file as text, and the drafts that can be made from it. */
export function FileView({ orgId, repo, entry }: { orgId: string; repo: Repo; entry: TreeEntry }) {
  // One draft at a time, for this file: starting one clears the other. Nothing is saved, so
  // closing a draft is final.
  const tests = useMutation({
    mutationFn: async () => testDraftApi.draft(await accessToken(), orgId, repo.id, entry.path),
  });
  const docs = useMutation({
    mutationFn: async () => docDraftApi.draft(await accessToken(), orgId, repo.id, entry.path),
  });
  const busy = tests.isPending || docs.isPending;
  const file = useQuery({
    queryKey: ["org", orgId, "repo", repo.id, "file", entry.path],
    queryFn: async () => repoApi.file(await accessToken(), orgId, repo.id, entry.path),
    staleTime: STALE,
  });
  if (file.isPending) return <FileLoading path={entry.path} />;
  if (file.isError)
    return (
      <ErrorState onRetry={() => file.refetch()}>
        {file.error instanceof ApiError ? file.error.message : "Couldn’t load this file."}
      </ErrorState>
    );
  const f = file.data;
  const facts = [f.content !== null && `${f.lines.toLocaleString()} ${f.lines === 1 ? "line" : "lines"}`, formatSize(f.size), f.language];
  const mapped = repo.index.mapped_at !== null && f.language !== null && MAPPED_LANGUAGES.has(f.language);

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 border-b border-border px-4 py-2.5">
        <span className="figure flex-1 basis-32 text-xs text-muted-foreground">{facts.filter(Boolean).join(" · ")}</span>
        <span className="flex flex-wrap gap-2">
          {mapped && (
            <Link href={dependenciesHref(repo.id, f.path)} className={buttonVariants({ size: "sm" })}>
              <Waypoints aria-hidden className="h-3.5 w-3.5" /> Show its map
            </Link>
          )}
          {f.content !== null && canDraftTests(f.path, f.language) && (
            <Button
              size="sm"
              onClick={() => {
                docs.reset();
                tests.mutate();
              }}
              disabled={busy}
            >
              {tests.isPending ? "Drafting…" : "Draft tests"}
            </Button>
          )}
          {f.content !== null && canDraftDocs(f.language) && (
            <Button
              size="sm"
              onClick={() => {
                tests.reset();
                docs.mutate();
              }}
              disabled={busy}
            >
              {docs.isPending ? "Drafting…" : "Draft docs"}
            </Button>
          )}
          <a href={f.html_url} target="_blank" rel="noopener noreferrer" className={buttonVariants({ size: "sm" })}>
            Open on GitHub <ExternalLink aria-hidden className="h-3.5 w-3.5" />
          </a>
        </span>
      </div>
      <Draft of={tests} loading="Reading the file and drafting tests…" failed="Couldn’t draft tests for this file.">
        {(draft) => <TestDraftView draft={draft} repo={repo} onClose={() => tests.reset()} />}
      </Draft>
      <Draft of={docs} loading="Reading the file and drafting documentation…" failed="Couldn’t draft documentation for this file.">
        {(draft) => <DocDraftView draft={draft} repo={repo} onClose={() => docs.reset()} />}
      </Draft>
      {(f.withheld_lines > 0 || f.truncated) && (
        <ul className="space-y-1 border-b border-border bg-warning/10 px-4 py-2.5 text-xs leading-relaxed">
          {f.withheld_lines > 0 && (
            <li>
              {f.withheld_lines} {f.withheld_lines === 1 ? "line looks" : "lines look"} like a credential and{" "}
              {f.withheld_lines === 1 ? "is" : "are"} hidden.
            </li>
          )}
          {f.truncated && <li>Only the first {f.lines.toLocaleString()} lines are shown. Open it on GitHub for the rest.</li>}
        </ul>
      )}
      <Contents file={f} />
    </Card>
  );
}

/** What asking for a draft came to: waiting, refused, or the draft itself. */
function Draft<T>({
  of,
  loading,
  failed,
  children,
}: {
  of: UseMutationResult<T, Error, void>;
  loading: string;
  failed: string;
  children: (draft: T) => ReactNode;
}) {
  if (of.isIdle) return null;
  return (
    <div className="border-b border-border bg-foreground/[0.025] p-3 sm:p-4">
      {of.isPending && <LoadingState>{loading}</LoadingState>}
      {of.isError && (
        <ErrorState onRetry={() => of.mutate()}>{of.error instanceof ApiError ? of.error.message : failed}</ErrorState>
      )}
      {of.isSuccess && children(of.data)}
    </div>
  );
}

function Contents({ file }: { file: RepoFile }) {
  if (file.not_shown) return <p className="px-4 py-4 text-sm text-muted-foreground">{NOT_SHOWN[file.not_shown]}</p>;
  if (!file.content) return <p className="px-4 py-4 text-sm text-muted-foreground">This file is empty.</p>;
  return (
    <div tabIndex={0} role="region" aria-label="File contents" className="overflow-x-auto py-2 focus-visible:-outline-offset-2">
      <table className="w-full border-collapse font-mono text-xs leading-5">
        <tbody>
          {file.content.split("\n").map((text, i) => (
            <tr key={i} id={`L${i + 1}`} className="landing-spot hover:bg-foreground/[0.035]">
              <td className="w-12 select-none pl-4 pr-3 text-right align-top text-muted-foreground">{i + 1}</td>
              <td className={cn("px-2 pr-4", text === WITHHELD ? "italic text-muted-foreground" : "whitespace-pre")}>{text}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const LINES = ["w-2/5", "w-3/5", "w-1/2", "w-1/4", "w-2/3", "w-1/3", "w-1/2", "w-2/5", "w-3/5", "w-1/4"];

function FileLoading({ path }: { path: string }) {
  return (
    <Card role="status">
      <span className="sr-only">Reading {path} from GitHub…</span>
      <div className="flex justify-between border-b border-border px-4 py-3">
        <Skeleton className="h-4 w-36" />
        <Skeleton className="h-4 w-24" />
      </div>
      <div className="space-y-2.5 px-4 py-4">
        {LINES.map((width, i) => (
          <Skeleton key={i} className={cn("h-3", width)} />
        ))}
      </div>
    </Card>
  );
}
