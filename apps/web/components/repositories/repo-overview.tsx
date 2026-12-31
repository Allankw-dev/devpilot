"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { IndexCell } from "@/components/index-cell";
import { LeanedOn } from "@/components/repositories/leaned-on";
import { RepoStanding } from "@/components/repositories/repo-standing";
import { Card } from "@/components/ui/card";
import { Slab } from "@/components/ui/slab";
import { ErrorState } from "@/components/ui/states";
import { Switch } from "@/components/ui/switch";
import { WithAside } from "@/components/ui/with-aside";
import { ApiError, codeApi, repoApi, type Repo } from "@/lib/api";
import { cancelErrorMessage } from "@/lib/cancel";
import { config } from "@/lib/config";
import { accessToken } from "@/lib/supabase/token";
import { cn } from "@/lib/utils";

/** A per-repository switch. Admins change it; everyone sees it. */
function RepoSwitch({
  orgId,
  title,
  description,
  on,
  canConfigure,
  save,
}: {
  orgId: string;
  title: string;
  description: string;
  on: boolean;
  canConfigure: boolean;
  save: (token: string, enabled: boolean) => Promise<unknown>;
}) {
  const queryClient = useQueryClient();
  const toggle = useMutation({
    mutationFn: async (enabled: boolean) => save(await accessToken(), enabled),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["org", orgId, "repos"] }),
  });
  const shown = toggle.isPending ? toggle.variables : on; // it moves at once, and back if the server refuses
  return (
    <section aria-label={title} className="px-4 py-4 sm:px-5">
      <div className="flex items-start justify-between gap-5">
        <div className="min-w-0">
          <h3 className="text-sm font-medium">{title}</h3>
          <p className="mt-1 max-w-[68ch] text-xs leading-relaxed text-muted-foreground">{description}</p>
          {!canConfigure && <p className="mt-1.5 text-xs text-muted-foreground">Only admins can change this.</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2.5 pt-0.5">
          <span className={cn("text-xs font-medium", !shown && "text-muted-foreground")}>{shown ? "On" : "Off"}</span>
          {canConfigure && <Switch label={title} on={shown} disabled={toggle.isPending} onChange={(next) => toggle.mutate(next)} />}
        </div>
      </div>
      {toggle.isError && (
        <ErrorState className="mt-3">
          {toggle.error instanceof ApiError ? toggle.error.message : `Could not change ${title.toLowerCase()}.`}
        </ErrorState>
      )}
    </section>
  );
}

function CodeIndex({ orgId, repo, canIndex }: { orgId: string; repo: Repo; canIndex: boolean }) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["org", orgId, "repos"] });
  const start = useMutation({
    mutationFn: async () => codeApi.startIndex(await accessToken(), orgId, repo.id),
    onSettled: refresh,
  });
  const cancel = useMutation({
    mutationFn: async () => codeApi.cancelIndex(await accessToken(), orgId, repo.id),
    onSettled: refresh,
  });
  const cell = (
    <>
      <IndexCell
        repo={repo}
        canIndex={canIndex}
        busy={start.isPending}
        onStart={() => start.mutate()}
        onCancel={() => cancel.mutate()}
        cancelling={cancel.isPending}
        cancelError={cancel.isError ? cancelErrorMessage(cancel.error) : null}
      />
      {start.isError && (
        <ErrorState className="mt-3">{start.error instanceof ApiError ? start.error.message : "Could not start indexing."}</ErrorState>
      )}
    </>
  );
  // Until there is a map, making one is what this page is for.
  if (repo.index.mapped_at === null)
    return (
      <Slab role="region" aria-label="Code index" className="p-5 sm:p-6 lg:p-7">
        <h2 className="text-xl font-medium tracking-[-0.01em] lg:text-2xl">See what a change here can reach</h2>
        <p className="mb-6 mt-1.5 max-w-[60ch] text-sm leading-relaxed text-muted-foreground">
          Indexing reads the default branch once and draws which file uses which. Secrets and build output are skipped.
        </p>
        {cell}
      </Slab>
    );
  return (
    <Card role="region" aria-label="Code index" className="p-4 sm:p-5">
      <h2 className="text-[0.9375rem] font-semibold">Code index</h2>
      <p className="mb-4 mt-0.5 text-xs text-muted-foreground">What {config.productName} knows about the default branch. Secrets and build output are skipped.</p>
      {cell}
    </Card>
  );
}

export function RepoOverview({
  orgId,
  repo,
  canIndex,
  canConfigure,
}: {
  orgId: string;
  repo: Repo;
  canIndex: boolean;
  canConfigure: boolean;
}) {
  return (
    <WithAside label="How it stands" aside={<RepoStanding repo={repo} />}>
      {repo.index.mapped_at !== null && <LeanedOn orgId={orgId} repo={repo} />}
      <CodeIndex orgId={orgId} repo={repo} canIndex={canIndex} />
      <Card>
        <h2 className="px-4 pt-4 text-[0.9375rem] font-semibold sm:px-5">What happens by itself</h2>
        <div className="divide-y divide-border">
          <RepoSwitch
            orgId={orgId}
            title="Automatic reviews"
            description={`Review each pull request when it opens, and again after new commits, without anyone asking. Drafts are skipped. Reviews stay in ${config.productName}: nothing is posted to GitHub. Each one uses one of the workspace's daily AI requests.`}
            on={repo.auto_review}
            canConfigure={canConfigure}
            save={(token, enabled) => repoApi.setAutoReview(token, orgId, repo.id, enabled)}
          />
          <RepoSwitch
            orgId={orgId}
            title="Posting briefs to GitHub"
            description="Let members post a pull request's merge brief as a comment on GitHub. Nothing is posted by itself: a person reads the exact comment and confirms it each time. One comment per pull request. Needs the GitHub App permission Pull requests: write."
            on={repo.brief_comments}
            canConfigure={canConfigure}
            save={(token, enabled) => repoApi.setBriefComments(token, orgId, repo.id, enabled)}
          />
        </div>
      </Card>
    </WithAside>
  );
}
