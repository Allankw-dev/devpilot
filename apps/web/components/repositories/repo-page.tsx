"use client";

import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Lock } from "lucide-react";
import { useSearchParams } from "next/navigation";

import { ReviewList } from "@/components/code-reviews/review-list";
import { BackLink, PageHeader } from "@/components/page-header";
import { RepoCommits } from "@/components/repositories/repo-commits";
import { RepoDependencies } from "@/components/repositories/repo-dependencies";
import { RepoFiles } from "@/components/repositories/repo-files";
import { RepoIssues } from "@/components/repositories/repo-issues";
import { RepoOverview } from "@/components/repositories/repo-overview";
import { useWorkspace } from "@/components/shell/workspace-provider";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { SectionTabs } from "@/components/ui/section-tabs";
import { ErrorState } from "@/components/ui/states";
import { orgApi } from "@/lib/api";
import { canWrite } from "@/lib/labels";
import { isAdmin } from "@/lib/roles";
import { parseTab } from "@/lib/repo-filter";
import { accessToken } from "@/lib/supabase/token";

const TABS = ["overview", "files", "commits", "pulls", "issues", "dependencies"] as const;

export function RepoPage({ repoId }: { repoId: string }) {
  const { org } = useWorkspace();
  const orgId = org?.id ?? "";
  const tab = parseTab(useSearchParams().get("tab"), TABS, "overview");
  const writer = canWrite(org?.role);

  const repos = useQuery({
    queryKey: ["org", orgId, "repos"],
    queryFn: async () => orgApi.repos(await accessToken(), orgId),
    enabled: !!org,
    refetchInterval: (q) =>
      q.state.data?.some((r) => r.index.status === "queued" || r.index.status === "running") ? 3000 : false,
  });

  const back = <BackLink href="/repositories">Repositories</BackLink>;

  if (!org || repos.isPending) return <PageSkeleton label="Loading repository…" />;
  if (repos.isError)
    return (
      <>
        {back}
        <ErrorState onRetry={() => repos.refetch()}>Couldn’t load this repository.</ErrorState>
      </>
    );
  const repo = repos.data.find((r) => r.id === repoId);
  if (!repo)
    return (
      <>
        {back}
        <ErrorState>Repository not found in this workspace.</ErrorState>
      </>
    );

  const base = `/repositories/${repo.id}`;
  return (
    <>
      {back}
      <PageHeader
        title={repo.full_name}
        description={repo.description ?? undefined}
        actions={
          <>
            {repo.private && (
              <Badge>
                <Lock aria-hidden className="mr-1 h-3 w-3" />
                private
              </Badge>
            )}
            {repo.archived && <Badge tone="warning">archived</Badge>}
            <a
              href={`https://github.com/${repo.full_name}`}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants()}
            >
              Open on GitHub <ExternalLink aria-hidden className="h-4 w-4" />
            </a>
          </>
        }
      />
      <SectionTabs
        label="Repository sections"
        active={tab}
        hrefFor={(id) => (id === "overview" ? base : `${base}?tab=${id}`)}
        tabs={[
          { id: "overview", label: "Overview" },
          { id: "files", label: "Files" },
          { id: "commits", label: "Commits" },
          { id: "pulls", label: "Pull requests", count: repo.open_pull_requests },
          { id: "issues", label: "Issues", count: repo.open_issues },
          { id: "dependencies", label: "Dependencies" },
        ]}
      />
      {tab === "overview" && (
        <RepoOverview orgId={org.id} repo={repo} canIndex={writer} canConfigure={isAdmin(org.role)} />
      )}
      {tab === "files" && <RepoFiles orgId={org.id} repo={repo} canBrowse={writer} />}
      {tab === "commits" && <RepoCommits orgId={org.id} repoId={repo.id} />}
      {tab === "pulls" && <ReviewList orgId={org.id} canReview={writer} repoId={repo.id} />}
      {tab === "issues" && <RepoIssues orgId={org.id} repo={repo} canPlan={writer} />}
      {tab === "dependencies" && <RepoDependencies orgId={org.id} repo={repo} />}
    </>
  );
}
