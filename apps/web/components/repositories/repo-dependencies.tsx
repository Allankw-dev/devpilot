"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import { DependencyFile } from "@/components/repositories/dependency-file";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { graphApi, type Repo } from "@/lib/api";
import { cleanPath, dependenciesHref, indexNote } from "@/lib/graph";
import { accessToken } from "@/lib/supabase/token";

function Figure({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="px-4 py-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1.5 text-2xl font-light leading-none tabular-nums">{children}</dd>
    </div>
  );
}

function FileLookup({ repoId, current }: { repoId: string; current: string }) {
  const router = useRouter();
  const [text, setText] = useState(current);
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const path = cleanPath(text);
        if (path) router.push(dependenciesHref(repoId, path));
      }}
    >
      <label className="min-w-64 flex-1 text-sm">
        <span className="mb-1 block text-xs text-muted-foreground">Look up a file by its path in the repository</span>
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="apps/api/app/main.py"
          className="font-mono"
          spellCheck={false}
          autoComplete="off"
        />
      </label>
      <Button type="submit" size="sm" disabled={!cleanPath(text)}>
        Show dependencies
      </Button>
    </form>
  );
}

/** How the files of a repository depend on each other, read from the indexed import statements. */
export function RepoDependencies({ orgId, repo }: { orgId: string; repo: Repo }) {
  const file = cleanPath(useSearchParams().get("file") ?? "");
  const summary = useQuery({
    queryKey: ["org", orgId, "repo", repo.id, "graph", repo.index.mapped_at],
    queryFn: async () => graphApi.summary(await accessToken(), orgId, repo.id),
  });

  if (summary.isPending) return <LoadingState>Reading the dependency graph…</LoadingState>;
  if (summary.isError)
    return <ErrorState onRetry={() => summary.refetch()}>Couldn’t load the dependency graph.</ErrorState>;

  const g = summary.data;
  const note = indexNote(g.index_status, g.analyzed_files);
  if (note) return <p className="text-sm text-muted-foreground">{note}</p>;

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        Read from the import statements in {g.languages.join(", ")} files
        {g.commit_sha && (
          <>
            {" "}at commit <code className="font-mono">{g.commit_sha.slice(0, 7)}</code>
          </>
        )}
        . Other languages, imports built at run time and path aliases other than <code className="font-mono">@/</code> are
        not counted.
      </p>

      <dl aria-label="Dependency graph facts" className="grid grid-cols-2 divide-x divide-y divide-border rounded-lg border border-border bg-card md:grid-cols-4 md:divide-y-0">
        <Figure label="Files in the map">{g.indexed_files}</Figure>
        <Figure label="Files whose imports are read">{g.analyzed_files}</Figure>
        <Figure label="File-to-file imports">{g.internal_links}</Figure>
        <Figure label="Circular imports">{g.cycle_count}</Figure>
      </dl>

      <FileLookup key={file} repoId={repo.id} current={file} />
      {file && <DependencyFile orgId={orgId} repo={repo} path={file} />}

      {!file && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader title="Most depended-on files" description="Changing these reaches the most other files" />
            {g.hotspots.length === 0 ? (
              <p className="px-4 py-3 text-sm text-muted-foreground">No file in this repository imports another.</p>
            ) : (
              <ol className="divide-y divide-border">
                {g.hotspots.map((h) => (
                  <li key={h.path} className="flex items-baseline justify-between gap-3 px-4 py-2">
                    <Link href={dependenciesHref(repo.id, h.path)} className="break-all font-mono text-xs text-primary hover:underline">
                      {h.path}
                    </Link>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      imported by {h.imported_by} {h.imported_by === 1 ? "file" : "files"}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </Card>

          <Card>
            <CardHeader
              title="Outside packages"
              description="By how many files use them. Python’s standard library is included."
            />
            {g.external.length === 0 ? (
              <p className="px-4 py-3 text-sm text-muted-foreground">No imports of outside packages found.</p>
            ) : (
              <ul className="divide-y divide-border">
                {g.external.map((x) => (
                  <li key={x.name} className="flex items-baseline justify-between gap-3 px-4 py-2">
                    <code className="break-all font-mono text-xs">{x.name}</code>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {x.files} {x.files === 1 ? "file" : "files"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card className="lg:col-span-2">
            <CardHeader
              title="Circular imports"
              description="Files that import each other in a circle. In Python these can fail at start-up; in any language they make a change harder to reason about."
            />
            {g.cycles.length === 0 ? (
              <p className="px-4 py-3 text-sm text-muted-foreground">None found.</p>
            ) : (
              <ul className="divide-y divide-border">
                {g.cycles.map((c) => (
                  <li key={c.files[0]} className="px-4 py-3">
                    <p className="text-xs text-muted-foreground">{c.size} files</p>
                    <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                      {c.files.map((p) => (
                        <Link key={p} href={dependenciesHref(repo.id, p)} className="break-all font-mono text-xs text-primary hover:underline">
                          {p}
                        </Link>
                      ))}
                    </p>
                    {c.truncated && <p className="mt-1 text-xs text-muted-foreground">Showing the first {c.files.length}.</p>}
                  </li>
                ))}
                {g.cycle_count > g.cycles.length && (
                  <li className="px-4 py-2 text-xs text-muted-foreground">
                    Showing the {g.cycles.length} largest of {g.cycle_count} cycles.
                  </li>
                )}
              </ul>
            )}
          </Card>
        </div>
      )}

      {g.unresolved_links > 0 && !file && (
        <p className="text-xs text-muted-foreground">
          {g.unresolved_links} {g.unresolved_links === 1 ? "import looks" : "imports look"} like a path inside the repository
          but match no indexed file (a skipped file, a generated file or a path alias). Open a file to see which.
        </p>
      )}
    </div>
  );
}
