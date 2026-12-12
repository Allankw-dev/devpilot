"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { ApiError, reviewApi, type FileImpact, type PullRequestImpact } from "@/lib/api";
import { accessToken } from "@/lib/supabase/token";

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
    <Card className="mt-4" role="region" aria-label="Impact">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold">Impact</h2>
          <p className="text-xs text-muted-foreground">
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
        <div className="px-4 py-3">
          {impact.isPending && <LoadingState>Following the imports…</LoadingState>}
          {impact.isError && (
            <ErrorState onRetry={() => impact.refetch()}>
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
      <p className="text-sm text-muted-foreground">
        {data.commit_sha === null
          ? "This repository has no finished index yet. Index it from its Overview tab, then look here again."
          : "GitHub lists no changed files for this pull request."}
      </p>
    );
  const known = data.files.filter((f) => f.state === "known").length;
  const unknown = data.files.length - known;
  return (
    <div className="space-y-3">
      <p className="text-sm">
        {known > 0
          ? `${count(known, "changed file")} can affect ${count(data.affected, "other file")}.`
          : "None of the changed files are in the import map, so their impact is unknown."}
        {data.untested > 0 && (
          <span className="text-warning"> No indexed test reaches {data.untested} of them.</span>
        )}
      </p>
      <ul className="divide-y divide-border rounded-md border border-border">
        {data.files.map((f) => (
          <li key={f.path}>
            <Row file={f} />
          </li>
        ))}
      </ul>
      <ul className="space-y-1 text-xs text-muted-foreground">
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
      <Badge>{file.status}</Badge>
      <span className="min-w-0 break-all font-mono text-[0.8rem] font-medium">{file.path}</span>
    </>
  );
  if (file.state !== "known")
    return (
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
        {name}
        <span className="ml-auto text-xs text-muted-foreground">
          {file.state === "not_indexed" ? "Unknown: not in the index yet" : "Unknown: imports aren’t read for this type of file"}
        </span>
      </div>
    );
  const facts = (
    <span className="ml-auto text-xs text-muted-foreground">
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
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
        {name}
        {facts}
      </div>
    );
  return (
    <details>
      <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-3 py-2 text-sm">
        {name}
        {facts}
      </summary>
      <ul className="space-y-1 border-t border-border px-3 py-2 text-xs">
        {file.files.map((a) => (
          <li key={a.path} className="flex flex-wrap justify-between gap-2">
            <span className="break-all font-mono">{a.path}</span>
            <span className="text-muted-foreground">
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
