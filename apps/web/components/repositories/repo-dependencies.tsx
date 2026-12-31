"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowLeft, Search } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import { Reach } from "@/components/code-reviews/reach";
import { FilePath } from "@/components/file-path";
import { DependencyFile } from "@/components/repositories/dependency-file";
import { FileMap } from "@/components/repositories/file-map";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Row, RowLink } from "@/components/ui/row";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { graphApi, type GraphSummary, type Repo } from "@/lib/api";
import { cleanPath, dependenciesHref, indexNote } from "@/lib/graph";
import { accessToken } from "@/lib/supabase/token";

function Figure({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="px-4 py-3.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="figure mt-1.5 text-2xl font-light leading-none">{children}</dd>
    </div>
  );
}

function FileLookup({ repoId, current }: { repoId: string; current: string }) {
  const router = useRouter();
  const [text, setText] = useState(current);
  return (
    <form
      className="flex items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const path = cleanPath(text);
        if (path) router.push(dependenciesHref(repoId, path), { scroll: false });
      }}
    >
      <label className="min-w-0 flex-1 text-sm sm:max-w-md">
        <span className="mb-1.5 block text-xs text-muted-foreground">Look up a file by its path in the repository</span>
        <Input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="apps/api/app/main.py"
          className="font-mono text-[0.8125rem]"
          spellCheck={false}
          autoComplete="off"
        />
      </label>
      <Button type="submit" disabled={!cleanPath(text)}>
        <Search aria-hidden className="h-4 w-4" />
        <span>
          Show<span className="max-sm:sr-only"> dependencies</span>
        </span>
      </Button>
    </form>
  );
}

function MapLoading() {
  return (
    <div role="status" className="space-y-6">
      <span className="sr-only">Reading the dependency graph…</span>
      <Skeleton className="h-9 w-full max-w-md" />
      <Skeleton className="h-72 rounded-lg" />
      <Skeleton className="h-20 rounded-lg" />
    </div>
  );
}

/** How the files of a repository depend on each other, read from the indexed import statements. */
export function RepoDependencies({ orgId, repo }: { orgId: string; repo: Repo }) {
  const file = cleanPath(useSearchParams().get("file") ?? "");
  const summary = useQuery({
    queryKey: ["org", orgId, "repo", repo.id, "graph", repo.index.mapped_at],
    queryFn: async () => graphApi.summary(await accessToken(), orgId, repo.id),
  });

  if (summary.isPending) return <MapLoading />;
  if (summary.isError)
    return <ErrorState onRetry={() => summary.refetch()}>Couldn’t load the dependency graph.</ErrorState>;

  const g = summary.data;
  const note = indexNote(g.index_status, g.analyzed_files);
  if (note) return <p className="max-w-[68ch] text-sm text-muted-foreground">{note}</p>;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 basis-72">
          <FileLookup key={file} repoId={repo.id} current={file} />
        </div>
        {file && (
          <Link href={dependenciesHref(repo.id)} scroll={false} className="group inline-flex h-9 items-center gap-1.5 rounded-sm text-sm font-medium text-primary hover:underline">
            <ArrowLeft aria-hidden className="h-4 w-4 transition-transform duration-(--time-quick) group-hover:-translate-x-0.5" /> The whole repository
          </Link>
        )}
      </div>
      {file ? <DependencyFile orgId={orgId} repo={repo} path={file} /> : <WholeRepo orgId={orgId} repo={repo} graph={g} />}
      <p className="max-w-[80ch] text-xs leading-relaxed text-muted-foreground">
        Read from the import statements in {g.languages.join(", ")} files
        {g.commit_sha && (
          <>
            {" "}at commit <code className="font-mono">{g.commit_sha.slice(0, 7)}</code>
          </>
        )}
        . Other languages, imports built at run time and path aliases other than <code className="font-mono">@/</code> are
        not counted.
      </p>
    </div>
  );
}

/** The map around the file most others import. The page stands without it, so while it loads or if it fails nothing else waits. */
function TopFile({ orgId, repo, path }: { orgId: string; repo: Repo; path: string }) {
  const top = useQuery({
    queryKey: ["org", orgId, "repo", repo.id, "graph", "file", path, repo.index.mapped_at],
    queryFn: async () => graphApi.file(await accessToken(), orgId, repo.id, path),
    placeholderData: keepPreviousData,
  });
  if (top.isPending) return <Skeleton className="h-72 rounded-lg" />;
  if (top.isError) return null;
  return <FileMap repoId={repo.id} file={top.data} label="The file most others import. Pick one beside it to see its own map." />;
}

function WholeRepo({ orgId, repo, graph: g }: { orgId: string; repo: Repo; graph: GraphSummary }) {
  return (
    <>
      {g.hotspots.length > 0 && <TopFile orgId={orgId} repo={repo} path={g.hotspots[0].path} />}

      <dl aria-label="Dependency graph facts" className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border shadow-panel md:grid-cols-4 *:bg-card">
        <Figure label="Files in the map">{g.indexed_files}</Figure>
        <Figure label="Files whose imports are read">{g.analyzed_files}</Figure>
        <Figure label="File-to-file imports">{g.internal_links}</Figure>
        <Figure label="Circular imports">{g.cycle_count}</Figure>
      </dl>

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader title="Most depended-on files" description="Changing these reaches the most other files" />
          {g.hotspots.length === 0 ? (
            <p className="px-4 pb-4 text-sm text-muted-foreground">No file in this repository imports another.</p>
          ) : (
            <ol className="divide-y divide-border border-t border-border">
              {g.hotspots.map((h) => (
                <Row key={h.path} className="py-2.5">
                  <div className="min-w-0 flex-1 basis-52">
                    <RowLink href={dependenciesHref(repo.id, h.path)} className="font-normal">
                      <FilePath path={h.path} />
                    </RowLink>
                  </div>
                  <span className="flex min-w-0 max-w-full flex-col gap-1.5 sm:items-end">
                    <Reach total={h.imported_by} tests={0} />
                    <span className="figure text-xs text-muted-foreground">
                      imported by {h.imported_by} {h.imported_by === 1 ? "file" : "files"}
                    </span>
                  </span>
                </Row>
              ))}
            </ol>
          )}
        </Card>

        <Card>
          <CardHeader title="Outside packages" description="By how many files use them. Python’s standard library is included." />
          {g.external.length === 0 ? (
            <p className="px-4 pb-4 text-sm text-muted-foreground">No imports of outside packages found.</p>
          ) : (
            <ul className="space-y-3 border-t border-border px-4 py-4">
              {g.external.map((x) => (
                <li key={x.name}>
                  <div className="flex items-baseline justify-between gap-3">
                    <code className="font-mono text-[0.8125rem] wrap-anywhere">{x.name}</code>
                    <span className="figure shrink-0 text-xs text-muted-foreground">
                      {x.files} {x.files === 1 ? "file" : "files"}
                    </span>
                  </div>
                  <span aria-hidden className="mt-1.5 block h-1 rounded-full bg-foreground/8">
                    <span className="block h-full rounded-full bg-foreground/45" style={{ width: `${(x.files / g.external[0].files) * 100}%` }} />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Card>
        <CardHeader
          title="Circular imports"
          description="Files that import each other in a circle. In Python these can fail at start-up; in any language they make a change harder to reason about."
        />
        {g.cycles.length === 0 ? (
          <p className="px-4 pb-4 text-sm text-muted-foreground">None found.</p>
        ) : (
          <ul className="divide-y divide-border border-t border-border">
            {g.cycles.map((c) => (
              <li key={c.files[0]} className="px-4 py-3.5">
                <p className="figure text-xs text-muted-foreground">{c.size} files</p>
                <p className="mt-2 flex flex-wrap gap-2">
                  {c.files.map((p) => (
                    <Link
                      key={p}
                      href={dependenciesHref(repo.id, p)}
                      scroll={false}
                      className="press rounded-md border border-border-strong/60 px-2.5 py-1 leading-5 hover:border-border-strong hover:bg-elevated"
                    >
                      <FilePath path={p} className="text-xs" />
                    </Link>
                  ))}
                </p>
                {c.truncated && <p className="mt-2 text-xs text-muted-foreground">Showing the first {c.files.length}.</p>}
              </li>
            ))}
            {g.cycle_count > g.cycles.length && (
              <li className="px-4 py-3 text-xs text-muted-foreground">
                Showing the {g.cycles.length} largest of {g.cycle_count} cycles.
              </li>
            )}
          </ul>
        )}
      </Card>

      {g.unresolved_links > 0 && (
        <p className="max-w-[80ch] text-xs leading-relaxed text-muted-foreground">
          {g.unresolved_links} {g.unresolved_links === 1 ? "import looks" : "imports look"} like a path inside the repository
          but match no indexed file (a skipped file, a generated file or a path alias). Open a file to see which.
        </p>
      )}
    </>
  );
}
