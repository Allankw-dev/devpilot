"use client";

import { useQuery } from "@tanstack/react-query";
import { ChevronRight, CornerDownRight } from "lucide-react";
import { useState } from "react";

import { Reach } from "@/components/code-reviews/reach";
import { FilePath } from "@/components/file-path";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { ApiError, reviewApi, type FileImpact, type PullRequestImpact } from "@/lib/api";
import { accessToken } from "@/lib/supabase/token";
import { cn } from "@/lib/utils";

const ROW = "flex flex-wrap items-center gap-x-2.5 gap-y-1.5 px-4 py-3 text-sm sm:px-6";
const MOST_STEPS = 5; // deeper ones stay at this indent, so a phone can still show them

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * What the pull request could affect, worked out from the repository's import statements (no AI).
 * Asked for with a button, like the changed files, because each look is a GitHub request.
 */
export function Impact({ orgId, prId }: { orgId: string; prId: string }) {
  const [open, setOpen] = useState(false);
  const impact = useQuery({
    queryKey: ["org", orgId, "pull-request", prId, "impact"],
    queryFn: async () => reviewApi.impact(await accessToken(), orgId, prId),
    enabled: open,
    staleTime: 5 * 60_000,
  });
  return (
    <Card role="region" aria-label="Impact">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
        <div>
          <h2 className="text-[0.9375rem] font-semibold tracking-[-0.005em]">Impact</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Files that depend on this change, read from the code’s imports. Uses no AI requests.
          </p>
        </div>
        {!open && (
          <Button size="sm" onClick={() => setOpen(true)}>
            Show impact
          </Button>
        )}
      </div>
      {open && (
        <div className="border-t border-border">
          {impact.isPending && <SkeletonRows label="Following the imports…" rows={3} className="sm:px-2" />}
          {impact.isError && (
            <ErrorState className="px-4 py-4 sm:px-6" onRetry={() => impact.refetch()}>
              {impact.error instanceof ApiError ? impact.error.message : "Couldn’t work out the impact."}
            </ErrorState>
          )}
          {impact.data && <Report data={impact.data} />}
        </div>
      )}
    </Card>
  );
}

function Report({ data }: { data: PullRequestImpact }) {
  if (data.files.length === 0)
    return (
      <p className="px-4 py-5 text-sm text-muted-foreground sm:px-6">
        {data.commit_sha === null
          ? "This repository has no finished index yet. Index it from its Overview tab, then look here again."
          : "GitHub lists no changed files for this pull request."}
      </p>
    );
  const known = data.files.filter((f) => f.state === "known").length;
  const unknown = data.files.length - known;
  return (
    <div className="arrive">
      <p className="px-4 py-4 text-[0.9375rem] sm:px-6">
        {known > 0
          ? `${count(known, "changed file")} can affect ${count(data.affected, "other file")}.`
          : "None of the changed files are in the import map, so their impact is unknown."}
        {data.untested > 0 && (
          <span className="text-warning"> No indexed test reaches {data.untested} of them.</span>
        )}
      </p>
      <ul className="divide-y divide-border border-y border-border">
        {data.files.map((f) => (
          <li key={f.path}>
            <Row file={f} />
          </li>
        ))}
      </ul>
      <ul className="space-y-1 px-4 py-4 text-xs leading-relaxed text-muted-foreground sm:px-6">
        <li>
          Based on the default branch as last indexed
          {data.commit_sha && (
            <>
              {" "}at <span className="font-mono">{data.commit_sha.slice(0, 7)}</span>
            </>
          )}
          . A test “reaches” a file when it imports it, directly or through other files; that doesn’t mean it
          checks this change.
        </li>
        {unknown > 0 && known > 0 && <li>{count(unknown, "file")} couldn’t be checked, so the real impact may be wider.</li>}
        {data.changed_tests > 0 && <li>This pull request also changes {count(data.changed_tests, "test file")}.</li>}
        {!data.complete && <li>This pull request has more files than could be read, so this is only part of its impact.</li>}
      </ul>
    </div>
  );
}

function Row({ file }: { file: FileImpact }) {
  const name = (
    <>
      <FilePath path={file.path} />
      <Badge>{file.status}</Badge>
    </>
  );
  if (file.state !== "known")
    return (
      <div className={cn(ROW, "sm:pl-11.5")}>
        {name}
        <span className="text-xs text-muted-foreground sm:ml-auto">
          {file.state === "not_indexed" ? "Unknown: not in the index yet" : "Unknown: imports aren’t read for this type of file"}
        </span>
      </div>
    );
  const facts = (
    <span className="text-xs text-muted-foreground sm:ml-auto">
      {file.total === 0 ? "Nothing imports it" : `${count(file.total, "file")}, ${file.direct} directly`}
      {!file.is_test && file.status !== "removed" && (
        <>
          {" · "}
          {file.tests === 0 ? (
            <span className="text-warning">no indexed test reaches it</span>
          ) : (
            `${count(file.tests, "test")} ${file.tests === 1 ? "reaches" : "reach"} it`
          )}
        </>
      )}
    </span>
  );
  if (file.total === 0)
    return (
      <div className={cn(ROW, "sm:pl-11.5")}>
        {name}
        {facts}
      </div>
    );
  return (
    <details className="opens">
      <summary className={cn(ROW, "cursor-pointer transition-colors hover:bg-foreground/[0.035]")}>
        <ChevronRight aria-hidden className="turns -mr-1 h-4 w-4 shrink-0 text-muted-foreground" />
        {name}
        {facts}
        <span className="basis-full pl-5">
          <Reach total={file.total} tests={file.is_test ? 0 : file.tests} />
        </span>
      </summary>
      <ul className="space-y-1.5 bg-foreground/[0.025] px-4 pb-4 pt-3 text-xs sm:px-6">
        {file.files.map((a) => (
          // Set in by how far it is from the change: direct imports first, then what imports those.
          <li key={a.path} className="flex flex-wrap items-center gap-x-2 gap-y-0.5" style={{ paddingLeft: `${Math.min(a.depth, MOST_STEPS) * 1.25}rem` }}>
            <CornerDownRight aria-hidden className="h-3.5 w-3.5 shrink-0 text-border-strong" />
            <FilePath path={a.path} className="text-xs" />
            <span className="text-muted-foreground sm:ml-auto">
              {a.depth === 1 ? "imports it" : `through ${count(a.depth - 1, "other file")}`}
            </span>
          </li>
        ))}
        {file.truncated && (
          <li className="text-muted-foreground">
            Showing the nearest {file.files.length} of {file.total}.
          </li>
        )}
      </ul>
    </details>
  );
}
