"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { IndexCell } from "@/components/index-cell";
import { cancelErrorMessage } from "@/lib/cancel";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ApiError, codeApi, repoApi, type Repo } from "@/lib/api";
import { config } from "@/lib/config";
import { ago } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { ErrorState } from "@/components/ui/states";
import { CI_LABEL } from "@/lib/labels";
import { accessToken } from "@/lib/supabase/token";

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-md border border-border px-4 py-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-lg font-semibold">{children}</p>
    </div>
  );
}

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
  return (
    <Card role="region" aria-label={title}>
      <CardHeader title={title} description={description} />
      <div className="flex flex-wrap items-center gap-3 px-4 py-4 text-sm">
        <Badge tone={on ? "success" : "neutral"}>{on ? "On" : "Off"}</Badge>
        {canConfigure ? (
          <Button size="sm" disabled={toggle.isPending} onClick={() => toggle.mutate(!on)}>
            {toggle.isPending ? "Saving…" : on ? "Turn off" : "Turn on"}
          </Button>
        ) : (
          <span className="text-muted-foreground">Only admins can change this.</span>
        )}
      </div>
      {toggle.isError && (
        <ErrorState className="mx-4 mb-4">
          {toggle.error instanceof ApiError ? toggle.error.message : `Could not change ${title.toLowerCase()}.`}
        </ErrorState>
      )}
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
  const queryClient = useQueryClient();
  const start = useMutation({
    mutationFn: async () => codeApi.startIndex(await accessToken(), orgId, repo.id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["org", orgId, "repos"] }),
  });
  const cancel = useMutation({
    mutationFn: async () => codeApi.cancelIndex(await accessToken(), orgId, repo.id),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["org", orgId, "repos"] }),
  });
  const ci = CI_LABEL[repo.ci];
  return (
    <div className="space-y-6">
      <section aria-label="Repository facts" className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Fact label="Open pull requests">{repo.open_pull_requests}</Fact>
        <Fact label="Open issues">{repo.open_issues}</Fact>
        <Fact label="CI on the default branch">
          <Badge tone={ci.tone}>{ci.text}</Badge>
        </Fact>
        <Fact label="Default branch">
          <span className="font-mono text-base">{repo.default_branch ?? "n/a"}</span>
        </Fact>
        <Fact label="Main language">{repo.language ?? "n/a"}</Fact>
        <Fact label="Last commit">
          <span className="text-base">{ago(repo.last_commit_at)}</span>
        </Fact>
        <Fact label="Last push">
          <span className="text-base">{ago(repo.pushed_at)}</span>
        </Fact>
        <Fact label="Visibility">
          <span className="text-base">{repo.private ? "Private" : "Public"}</span>
        </Fact>
      </section>

      <Card>
        <CardHeader
          title="Code index"
          description="First the dependency map, behind Impact and the merge brief: it needs no AI. Then AI search, so the AI can answer questions about this repository. Secrets and build output are skipped."
        />
        <div className="px-4 py-4 text-sm">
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
            <ErrorState className="mt-2">{start.error instanceof ApiError ? start.error.message : "Could not start indexing."}</ErrorState>
          )}
        </div>
      </Card>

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
  );
}
