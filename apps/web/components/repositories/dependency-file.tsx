"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import Link from "next/link";

import { FilePath } from "@/components/file-path";
import { FileMap } from "@/components/repositories/file-map";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { ApiError, graphApi, type GraphFile, type Repo } from "@/lib/api";
import { config } from "@/lib/config";
import { dependenciesHref, impactSentence, KIND_LABEL, sourceLink } from "@/lib/graph";
import { accessToken } from "@/lib/supabase/token";
import { cn } from "@/lib/utils";

function PathLink({ repoId, path }: { repoId: string; path: string }) {
  return (
    <Link href={dependenciesHref(repoId, path)} scroll={false} className="rounded-sm decoration-primary hover:underline">
      <FilePath path={path} />
    </Link>
  );
}

function Line({ repo, sha, path, line }: { repo: Repo; sha: string | null; path: string; line: number }) {
  const href = sourceLink(repo, sha, path, line);
  const text = `line ${line}`;
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" className="shrink-0 rounded-sm font-mono text-xs text-primary hover:underline">
      {text}
    </a>
  ) : (
    <span className="shrink-0 font-mono text-xs text-muted-foreground">{text}</span>
  );
}

/** The files a change could reach, the nearest first. */
function byDepth(files: GraphFile["impact"]["files"]): [depth: number, paths: string[]][] {
  const groups = new Map<number, string[]>();
  for (const f of files) groups.set(f.depth, [...(groups.get(f.depth) ?? []), f.path]);
  return [...groups].sort(([a], [b]) => a - b);
}

/** One file: what it imports, who imports it, and what a change to it could reach. */
export function DependencyFile({ orgId, repo, path }: { orgId: string; repo: Repo; path: string }) {
  const file = useQuery({
    queryKey: ["org", orgId, "repo", repo.id, "graph", "file", path, repo.index.mapped_at],
    queryFn: async () => graphApi.file(await accessToken(), orgId, repo.id, path),
    retry: (count, err) => !(err instanceof ApiError && err.status === 404) && count < 2,
    placeholderData: keepPreviousData, // the old map stays until the new one can take its place
  });

  if (file.isPending)
    return (
      <div role="status">
        <span className="sr-only">Reading {path}…</span>
        <Skeleton className="h-72 rounded-lg" />
      </div>
    );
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
    <div aria-busy={file.isPlaceholderData} className={cn("flex flex-col gap-6 transition-opacity", file.isPlaceholderData && "opacity-60 delay-200")}>
      {f.analyzed ? (
        <FileMap key={f.path} repoId={repo.id} file={f} label="One file and its neighbours. Pick one to see its own map." />
      ) : (
        <div>
          <h3>
            <FilePath path={f.path} className="text-[0.9375rem]" />
          </h3>
          <p role="note" className="mt-2 max-w-[68ch] text-sm text-warning">
            {config.productName} does not read imports in this kind of file, so the lists below are unknown, not empty.
          </p>
        </div>
      )}

      <Card>
        <CardHeader title="Could be affected if this file changes" description={f.analyzed ? impactSentence(f.impact) : undefined} />
        {byDepth(f.impact.files).map(([depth, paths]) => (
          <section key={depth} className="grid gap-x-6 gap-y-2 border-t border-border px-4 py-3.5 md:grid-cols-[9rem_minmax(0,1fr)]">
            <h4 className="text-xs font-medium leading-5 text-muted-foreground">{depth === 1 ? "Imports it" : `${depth} steps away`}</h4>
            <ul className="grid gap-x-6 gap-y-1.5 lg:grid-cols-2">
              {paths.map((p) => (
                <li key={p} className="min-w-0 leading-5">
                  <PathLink repoId={repo.id} path={p} />
                </li>
              ))}
            </ul>
          </section>
        ))}
        {f.impact.truncated && (
          <p className="border-t border-border px-4 py-3 text-xs text-muted-foreground">
            Showing the nearest {f.impact.files.length} of {f.impact.total} files.
          </p>
        )}
        <p className="border-t border-border px-4 py-3 text-xs leading-relaxed text-muted-foreground">
          From import statements only. Code reached another way (imports built at run time, other languages) is not
          counted, so this is where to start looking, not a guarantee.
        </p>
      </Card>

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        <Card id="imports" role="region" aria-label="Imports" className="landing-spot">
          <CardHeader title="Imports" description={f.analyzed ? `${f.imports.length} import statements` : undefined} />
          {f.imports.length === 0 ? (
            <p className="px-4 pb-4 text-sm text-muted-foreground">{f.analyzed ? "Nothing." : "Not read."}</p>
          ) : (
            <ul className="divide-y divide-border border-t border-border">
              {f.imports.map((i) => (
                <li key={`${i.line}-${i.spec}-${i.path ?? ""}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2.5">
                  <div className="min-w-0 flex-1 basis-40">
                    {i.path ? <PathLink repoId={repo.id} path={i.path} /> : <code className="font-mono text-[0.8125rem] wrap-anywhere">{i.spec}</code>}
                    {i.path && i.path !== i.spec && <p className="font-mono text-xs text-muted-foreground wrap-anywhere">written as {i.spec}</p>}
                  </div>
                  <Badge tone={KIND_LABEL[i.kind].tone}>{KIND_LABEL[i.kind].text}</Badge>
                  <Line repo={repo} sha={f.commit_sha} path={f.path} line={i.line} />
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card id="imported-by" role="region" aria-label="Imported by" className="landing-spot">
          <CardHeader title="Imported by" description={f.analyzed ? `${f.imported_by.length} import statements` : undefined} />
          {f.imported_by.length === 0 ? (
            <p className="px-4 pb-4 text-sm text-muted-foreground">{f.analyzed ? "No other indexed file imports this one." : "Not read."}</p>
          ) : (
            <ul className="divide-y divide-border border-t border-border">
              {f.imported_by.map((i) => (
                <li key={`${i.path}-${i.line}`} className="flex items-baseline justify-between gap-3 px-4 py-2.5">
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
