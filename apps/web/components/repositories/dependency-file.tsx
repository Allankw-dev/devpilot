"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { ApiError, graphApi, type Repo } from "@/lib/api";
import { dependenciesHref, impactSentence, KIND_LABEL, sourceLink } from "@/lib/graph";
import { accessToken } from "@/lib/supabase/token";

function PathLink({ repoId, path }: { repoId: string; path: string }) {
  return (
    <Link href={dependenciesHref(repoId, path)} className="break-all font-mono text-xs text-primary hover:underline">
      {path}
    </Link>
  );
}

function Line({ repo, sha, path, line }: { repo: Repo; sha: string | null; path: string; line: number }) {
  const href = sourceLink(repo, sha, path, line);
  const text = `line ${line}`;
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" className="font-mono text-xs text-muted-foreground hover:underline">
      {text}
    </a>
  ) : (
    <span className="font-mono text-xs text-muted-foreground">{text}</span>
  );
}

/** One file: what it imports, who imports it, and what a change to it could reach. */
export function DependencyFile({ orgId, repo, path }: { orgId: string; repo: Repo; path: string }) {
  const file = useQuery({
    queryKey: ["org", orgId, "repo", repo.id, "graph", "file", path],
    queryFn: async () => graphApi.file(await accessToken(), orgId, repo.id, path),
    retry: (count, err) => !(err instanceof ApiError && err.status === 404) && count < 2,
  });

  if (file.isPending) return <LoadingState>Reading {path}…</LoadingState>;
  if (file.isError) {
    const missing = file.error instanceof ApiError && file.error.status === 404;
    return (
      <ErrorState onRetry={missing ? undefined : () => file.refetch()}>
        {missing ? (
          <>
            <span className="font-mono">{path}</span> is not in the index. Check the path (it is relative to the repository
            root), and note that skipped files (generated, binary or very large) are not indexed.
          </>
        ) : (
          "Couldn’t load this file."
        )}
      </ErrorState>
    );
  }

  const f = file.data;
  return (
    <div className="space-y-4">
      <div>
        <h3 className="break-all font-mono text-sm font-semibold">{f.path}</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {f.language ?? "unknown language"}
          {f.commit_sha && (
            <>
              {" · as of commit "}
              <code className="font-mono">{f.commit_sha.slice(0, 7)}</code>
            </>
          )}
        </p>
      </div>

      {!f.analyzed && (
        <p role="note" className="text-sm text-warning">
          DevPilot does not read imports in this kind of file, so the lists below are unknown, not empty.
        </p>
      )}

      <Card>
        <CardHeader title="Could be affected if this file changes" description={f.analyzed ? impactSentence(f.impact) : undefined} />
        {f.impact.files.length > 0 && (
          <ul className="divide-y divide-border">
            {f.impact.files.map((x) => (
              <li key={x.path} className="flex items-baseline justify-between gap-3 px-4 py-2">
                <PathLink repoId={repo.id} path={x.path} />
                <span className="shrink-0 text-xs text-muted-foreground">
                  {x.depth === 1 ? "imports it" : `${x.depth} steps away`}
                </span>
              </li>
            ))}
          </ul>
        )}
        {f.impact.truncated && (
          <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
            Showing the nearest {f.impact.files.length} of {f.impact.total} files.
          </p>
        )}
        <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
          From import statements only. Code reached another way (imports built at run time, other languages) is not
          counted, so this is where to start looking, not a guarantee.
        </p>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Imports" description={f.analyzed ? `${f.imports.length} import statements` : undefined} />
          {f.imports.length === 0 ? (
            <p className="px-4 py-3 text-sm text-muted-foreground">{f.analyzed ? "Nothing." : "Not read."}</p>
          ) : (
            <ul className="divide-y divide-border">
              {f.imports.map((i) => (
                <li key={`${i.line}-${i.spec}-${i.path ?? ""}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2">
                  <div className="min-w-0 flex-1">
                    {i.path ? (
                      <PathLink repoId={repo.id} path={i.path} />
                    ) : (
                      <code className="break-all font-mono text-xs">{i.spec}</code>
                    )}
                    {i.path && i.path !== i.spec && (
                      <p className="break-all font-mono text-xs text-muted-foreground">written as {i.spec}</p>
                    )}
                  </div>
                  <Badge tone={KIND_LABEL[i.kind].tone}>{KIND_LABEL[i.kind].text}</Badge>
                  <Line repo={repo} sha={f.commit_sha} path={f.path} line={i.line} />
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader title="Imported by" description={f.analyzed ? `${f.imported_by.length} import statements` : undefined} />
          {f.imported_by.length === 0 ? (
            <p className="px-4 py-3 text-sm text-muted-foreground">
              {f.analyzed ? "No other indexed file imports this one." : "Not read."}
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {f.imported_by.map((i) => (
                <li key={`${i.path}-${i.line}`} className="flex items-baseline justify-between gap-3 px-4 py-2">
                  <PathLink repoId={repo.id} path={i.path} />
                  <Line repo={repo} sha={f.commit_sha} path={i.path} line={i.line} />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
