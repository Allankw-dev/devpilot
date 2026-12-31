"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import Link from "next/link";

import { Reach } from "@/components/code-reviews/reach";
import { FilePath } from "@/components/file-path";
import { ROW_LINK } from "@/components/ui/row";
import { Skeleton } from "@/components/ui/skeleton";
import { Slab } from "@/components/ui/slab";
import { ErrorState } from "@/components/ui/states";
import { graphApi, type Repo } from "@/lib/api";
import { config } from "@/lib/config";
import { dependenciesHref } from "@/lib/graph";
import { accessToken } from "@/lib/supabase/token";

const SHOWN = 5;

/** The files most others import, so a change there needs the most care. Counted from import statements, no AI. */
export function LeanedOn({ orgId, repo }: { orgId: string; repo: Repo }) {
  const summary = useQuery({
    queryKey: ["org", orgId, "repo", repo.id, "graph", repo.index.mapped_at],
    queryFn: async () => graphApi.summary(await accessToken(), orgId, repo.id),
  });
  const files = summary.data?.hotspots.slice(0, SHOWN) ?? [];
  return (
    <Slab role="region" aria-label="Most depended-on files" className="p-5 sm:p-6 lg:p-7">
      <h2 className="text-xl font-medium tracking-[-0.01em] lg:text-2xl">What the rest of the code leans on</h2>
      <p className="mt-1.5 max-w-[60ch] text-sm leading-relaxed text-muted-foreground">
        A change in one of these reaches the most other files. Each tick is a file that imports it.
      </p>
      {summary.isPending && (
        <div role="status" className="mt-6 space-y-5">
          <span className="sr-only">Reading the dependency map…</span>
          {["w-3/5", "w-2/5", "w-1/2"].map((width) => (
            <Skeleton key={width} className={`h-3.5 ${width}`} />
          ))}
        </div>
      )}
      {summary.isError && (
        <ErrorState className="mt-5" onRetry={() => summary.refetch()}>
          Couldn’t load the dependency map.
        </ErrorState>
      )}
      {summary.isSuccess && files.length === 0 && <p className="mt-5 text-sm">No file in this repository imports another, as far as {config.productName} can read.</p>}
      {files.length > 0 && (
        <ol className="mt-4 divide-y divide-border">
          {files.map((f) => (
            <li key={f.path} className="group relative grid grid-cols-1 items-center gap-x-6 gap-y-2 py-3 before:pointer-events-none before:absolute before:-inset-x-3 before:inset-y-0 before:rounded-md before:transition-colors hover:before:bg-foreground/[0.05] sm:grid-cols-[minmax(0,1fr)_minmax(0,13.25rem)_6.5rem]">
              <Link href={dependenciesHref(repo.id, f.path)} className={ROW_LINK}>
                <FilePath path={f.path} />
              </Link>
              <span className="min-w-0 overflow-hidden max-sm:order-last">
                <Reach total={f.imported_by} tests={0} />
              </span>
              <span className="figure text-xs text-muted-foreground sm:text-right">
                in <span className="text-sm font-medium text-foreground">{f.imported_by}</span> {f.imported_by === 1 ? "file" : "files"}
              </span>
            </li>
          ))}
        </ol>
      )}
      {summary.isSuccess && (
        <Link href={dependenciesHref(repo.id)} className="group mt-4 inline-flex items-center gap-1.5 rounded-sm text-sm font-medium text-primary hover:underline">
          Open the dependency map <ArrowRight aria-hidden className="h-4 w-4 transition-transform duration-(--time-quick) group-hover:translate-x-0.5" />
        </Link>
      )}
    </Slab>
  );
}
