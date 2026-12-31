"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { useMemo } from "react";

import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Row, ROW_LINK } from "@/components/ui/row";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { repoApi } from "@/lib/api";
import { byDay, timeOf } from "@/lib/commit-days";
import { accessToken } from "@/lib/supabase/token";

const PAGE = 30;

export function RepoCommits({ orgId, repoId }: { orgId: string; repoId: string }) {
  const commits = useInfiniteQuery({
    queryKey: ["org", orgId, "repo", repoId, "commits"],
    queryFn: async ({ pageParam }) =>
      repoApi.commits(await accessToken(), orgId, repoId, { limit: PAGE, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, all) => (last.length === PAGE ? all.length * PAGE : undefined),
  });
  const days = useMemo(() => byDay(commits.data?.pages.flat() ?? []), [commits.data]);

  if (commits.isPending)
    return (
      <Card>
        <SkeletonRows label="Loading commits…" />
      </Card>
    );
  if (commits.isError)
    return (
      <ErrorState onRetry={() => commits.refetch()}>Couldn’t load commits.</ErrorState>
    );
  if (days.length === 0)
    return <p className="text-sm text-muted-foreground">No commits stored yet. Sync GitHub from the Integrations page.</p>;

  return (
    <div className="space-y-7">
      {days.map((day, i) => (
        <section key={`${day.label}-${day.commits[0].sha}`} className="grid items-start gap-x-6 gap-y-2.5 lg:grid-cols-[11rem_minmax(0,1fr)]">
          <h2 className="text-sm font-medium lg:sticky lg:top-22 lg:pt-4">
            {day.label}
            {/* The last day may go on in the commits not loaded yet, so it gets no number until they are. */}
            {(i < days.length - 1 || !commits.hasNextPage) && (
              <span className="figure ml-2 text-xs font-normal text-muted-foreground lg:ml-0 lg:mt-0.5 lg:block">
                {day.commits.length} {day.commits.length === 1 ? "commit" : "commits"}
              </span>
            )}
          </h2>
          <Card>
            <ul className="divide-y divide-border">
              {day.commits.map((c) => (
                <Row key={c.sha} className="flex-nowrap text-sm">
                  <Avatar name={c.author ?? "unknown"} className="h-8 w-8 text-[0.6875rem]" />
                  <div className="min-w-0 flex-1">
                    {c.url ? (
                      <a href={c.url} target="_blank" rel="noopener noreferrer" className={ROW_LINK}>
                        {c.message}
                      </a>
                    ) : (
                      <span className="font-medium">{c.message}</span>
                    )}
                    <p className="figure mt-0.5 text-xs text-muted-foreground">{[c.author ?? "unknown", timeOf(c.committed_at)].filter(Boolean).join(" · ")}</p>
                  </div>
                  <code className="rounded-sm bg-foreground/6 px-1.5 py-0.5 font-mono text-xs text-muted-foreground">{c.sha.slice(0, 7)}</code>
                </Row>
              ))}
            </ul>
          </Card>
        </section>
      ))}
      {commits.hasNextPage && (
        <div className="text-center">
          <Button onClick={() => commits.fetchNextPage()} disabled={commits.isFetchingNextPage}>
            {commits.isFetchingNextPage ? "Loading…" : "Load more"}
          </Button>
        </div>
      )}
    </div>
  );
}
