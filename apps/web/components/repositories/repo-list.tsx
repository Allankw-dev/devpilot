"use client";

import { useQuery } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { PageHeader } from "@/components/page-header";
import { useWorkspace } from "@/components/shell/workspace-provider";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Pager } from "@/components/ui/pager";
import { Checkbox, Input, Select } from "@/components/ui/input";
import { SkeletonRows } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { orgApi, type CiState } from "@/lib/api";
import { ago } from "@/lib/format";
import { CI_LABEL, INDEX_LABEL } from "@/lib/labels";
import { filterRepos, hasFilters, languagesOf, NO_FILTERS, paginate, type RepoFilters } from "@/lib/repo-filter";
import { accessToken } from "@/lib/supabase/token";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 10;
const CI_OPTIONS: CiState[] = ["passing", "failing", "running", "other", "none"];

const INDEX_DOT: Record<string, string> = {
  ready: "bg-success",
  mapped: "bg-success",
  queued: "bg-primary",
  running: "bg-primary motion-safe:animate-pulse",
  failed: "bg-danger",
};

export function RepoList() {
  const { org } = useWorkspace();
  const orgId = org?.id ?? "";
  const [filters, setFiltersState] = useState<RepoFilters>(NO_FILTERS);
  const [page, setPage] = useState(1);
  const setFilters = (next: RepoFilters) => {
    setFiltersState(next);
    setPage(1); // a new search starts at the first page
  };

  const repos = useQuery({
    queryKey: ["org", orgId, "repos"],
    queryFn: async () => orgApi.repos(await accessToken(), orgId),
    enabled: !!org,
    refetchInterval: (q) =>
      q.state.data?.some((r) => r.index.status === "queued" || r.index.status === "running") ? 3000 : false,
  });

  const all = useMemo(() => repos.data ?? [], [repos.data]);
  const languages = useMemo(() => languagesOf(all), [all]);
  const matching = useMemo(() => filterRepos(all, filters), [all, filters]);
  const { rows, page: current, pages } = paginate(matching, page, PAGE_SIZE);
  const archivedHidden = !filters.showArchived ? all.filter((r) => r.archived).length : 0;

  if (!org) {
    return (
      <>
        <PageHeader title="Repositories" />
        <p className="text-sm text-muted-foreground">Create a workspace on the dashboard first.</p>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Repositories"
        description="Repositories GitHub has shared with this workspace."
        actions={
          <Link href="/integrations" className={buttonVariants({ variant: "outline", size: "sm" })}>
            GitHub settings
          </Link>
        }
      />

      {repos.isPending && (
        <Card>
          <SkeletonRows label="Loading repositories…" />
        </Card>
      )}
      {repos.isError && (
        <ErrorState onRetry={() => repos.refetch()}>Couldn’t load repositories.</ErrorState>
      )}

      {repos.isSuccess && all.length === 0 && (
        <EmptyState
          title="No repositories yet"
          action={
            <Link href="/integrations" className={buttonVariants({ variant: "primary" })}>
              Connect GitHub
            </Link>
          }
        >
          Connect GitHub and choose which repositories to share, then sync.
        </EmptyState>
      )}

      {repos.isSuccess && all.length > 0 && (
        <>
          <form role="search" aria-label="Filter repositories" className="mb-4 flex flex-wrap items-center gap-2" onSubmit={(e) => e.preventDefault()}>
            <label className="sr-only" htmlFor="repo-search">
              Search repositories
            </label>
            <Input
              id="repo-search"
              type="search"
              placeholder="Search name or description"
              value={filters.q}
              onChange={(e) => setFilters({ ...filters, q: e.target.value })}
              className="w-full sm:w-64"
            />
            <label className="sr-only" htmlFor="repo-language">
              Language
            </label>
            <Select
              id="repo-language"
              value={filters.language}
              onChange={(e) => setFilters({ ...filters, language: e.target.value })}
            >
              <option value="">All languages</option>
              {languages.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </Select>
            <label className="sr-only" htmlFor="repo-ci">
              CI status
            </label>
            <Select
              id="repo-ci"
              value={filters.ci}
              onChange={(e) => setFilters({ ...filters, ci: e.target.value as CiState | "" })}
            >
              <option value="">Any CI status</option>
              {CI_OPTIONS.map((c) => (
                <option key={c} value={c}>
                  {CI_LABEL[c].text}
                </option>
              ))}
            </Select>
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={filters.showArchived}
                onChange={(e) => setFilters({ ...filters, showArchived: e.target.checked })}
              />
              Show archived{archivedHidden > 0 ? ` (${archivedHidden} hidden)` : ""}
            </label>
            {hasFilters(filters) && (
              <Button size="sm" variant="ghost" onClick={() => setFilters(NO_FILTERS)}>
                Clear filters
              </Button>
            )}
          </form>

          {matching.length === 0 ? (
            <p className="text-sm text-muted-foreground">No repositories match these filters.</p>
          ) : (
            <Card className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-b border-border text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2 font-normal">Repository</th>
                    <th className="hidden px-3 py-2 font-normal md:table-cell">Language</th>
                    <th className="hidden px-3 py-2 font-normal xl:table-cell">Branch</th>
                    <th className="hidden px-3 py-2 text-right font-normal sm:table-cell">PRs</th>
                    <th className="hidden px-3 py-2 text-right font-normal xl:table-cell">Issues</th>
                    <th className="px-3 py-2 font-normal">CI</th>
                    <th className="hidden px-3 py-2 font-normal sm:table-cell">Code index</th>
                    <th className="hidden px-3 py-2 font-normal md:table-cell">Last push</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className="group relative border-b border-border transition-colors last:border-0 hover:bg-foreground/[0.035]">
                      <td className="w-full max-w-0 break-words px-4 py-3">
                        <Link href={`/repositories/${r.id}`} className="font-medium after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-primary">
                          <span className="font-normal text-muted-foreground">{r.owner}/</span>
                          {r.full_name.slice(r.owner.length + 1)}
                        </Link>
                        <span className="ml-2 inline-flex items-center gap-1.5 align-middle">
                          {r.private && (
                            <span title="Private" className="text-muted-foreground">
                              <Lock aria-hidden className="h-3.5 w-3.5" />
                              <span className="sr-only">private</span>
                            </span>
                          )}
                          {r.archived && <Badge tone="warning">archived</Badge>}
                        </span>
                        {r.description && <p className="mt-0.5 truncate text-xs text-muted-foreground">{r.description}</p>}
                      </td>
                      <td className="hidden px-3 py-3 md:table-cell">{r.language ?? <span className="text-muted-foreground">n/a</span>}</td>
                      <td className="hidden px-3 py-3 font-mono text-xs xl:table-cell">{r.default_branch ?? "n/a"}</td>
                      <td className={cn("hidden px-3 py-3 text-right tabular-nums sm:table-cell", r.open_pull_requests === 0 && "text-muted-foreground")}>{r.open_pull_requests}</td>
                      <td className={cn("hidden px-3 py-3 text-right tabular-nums xl:table-cell", r.open_issues === 0 && "text-muted-foreground")}>{r.open_issues}</td>
                      <td className="px-3 py-3">
                        <Badge tone={CI_LABEL[r.ci].tone}>{CI_LABEL[r.ci].text}</Badge>
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-3 sm:table-cell">
                        <span className="inline-flex items-center gap-2">
                          <span aria-hidden className={cn("h-1.5 w-1.5 shrink-0 rounded-full", INDEX_DOT[r.index.status] ?? "bg-border-strong")} />
                          {INDEX_LABEL[r.index.status] ?? r.index.status}
                        </span>
                      </td>
                      <td className="hidden whitespace-nowrap px-3 py-3 text-muted-foreground md:table-cell">{ago(r.pushed_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
          <Pager page={current} pages={pages} total={matching.length} onPage={setPage} />
        </>
      )}
    </>
  );
}
