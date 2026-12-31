"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";

import { CodeSearch } from "@/components/code-search";
import { PageHeader } from "@/components/page-header";
import { useWorkspace } from "@/components/shell/workspace-provider";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState } from "@/components/ui/states";
import { orgApi } from "@/lib/api";
import { canWrite } from "@/lib/labels";
import { accessToken } from "@/lib/supabase/token";

export function SearchPage() {
  const { org } = useWorkspace();
  const orgId = org?.id ?? "";
  const repos = useQuery({
    queryKey: ["org", orgId, "repos"],
    queryFn: async () => orgApi.repos(await accessToken(), orgId),
    enabled: !!org,
  });

  if (!org) {
    return (
      <>
        <PageHeader title="Code search" />
        <p className="text-sm text-muted-foreground">Create a workspace on the dashboard first.</p>
      </>
    );
  }

  const indexed = (repos.data ?? []).filter((r) => r.index.searchable);
  return (
    <>
      <PageHeader
        title="Code search"
        description="Say what the code does, in your own words. Search compares meaning, so it finds the place even when the code uses other words."
      />
      {repos.isPending && (
        <div role="status">
          <span className="sr-only">Loading your repositories…</span>
          <Skeleton className="h-36 rounded-lg" />
        </div>
      )}
      {repos.isError && <ErrorState onRetry={() => void repos.refetch()}>Couldn’t load your repositories.</ErrorState>}
      {repos.isSuccess && indexed.length === 0 && (
        <EmptyState
          title="Index a repository to search it"
          action={
            <Link href="/repositories" className={buttonVariants({ variant: "primary" })}>
              Go to repositories
            </Link>
          }
        >
          Search needs an AI search index. If you indexed a repository and it isn’t here, its Overview tab says why.
          Secrets and build output are skipped.
        </EmptyState>
      )}
      {repos.isSuccess && indexed.length > 0 && !canWrite(org.role) && (
        <p className="text-sm text-muted-foreground">Viewers can’t search, because each search is an AI request. Ask an admin to make you a member.</p>
      )}
      {repos.isSuccess && indexed.length > 0 && canWrite(org.role) && <CodeSearch key={orgId} orgId={orgId} repos={repos.data} />}
    </>
  );
}
