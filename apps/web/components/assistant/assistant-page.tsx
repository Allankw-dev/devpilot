"use client";

import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { useMemo } from "react";

import { ConversationList } from "@/components/assistant/conversation-list";
import { ConversationView } from "@/components/assistant/conversation-view";
import { NewConversation } from "@/components/assistant/new-conversation";
import { PageHeader } from "@/components/page-header";
import { useWorkspace } from "@/components/shell/workspace-provider";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { orgApi } from "@/lib/api";
import { canWrite } from "@/lib/labels";
import { accessToken } from "@/lib/supabase/token";

export function AssistantPage() {
  const { org } = useWorkspace();
  const orgId = org?.id ?? "";
  const activeId = useSearchParams().get("c");
  const canAsk = canWrite(org?.role);

  const repos = useQuery({
    queryKey: ["org", orgId, "repos"],
    queryFn: async () => orgApi.repos(await accessToken(), orgId),
    enabled: !!org,
  });
  const repoMap = useMemo(() => new Map((repos.data ?? []).map((r) => [r.id, r])), [repos.data]);

  if (!org) {
    return (
      <>
        <PageHeader title="Assistant" />
        <p className="text-sm text-muted-foreground">Create a workspace on the dashboard first.</p>
      </>
    );
  }

  return (
    <div className="grid grid-cols-1 items-start gap-x-8 gap-y-6 xl:grid-cols-[14rem_minmax(0,1fr)]">
      <ConversationList orgId={orgId} activeId={activeId} />
      {activeId ? (
        <section aria-label="Conversation" className="min-w-0">
          <ConversationView key={activeId} orgId={orgId} conversationId={activeId} repos={repoMap} canAsk={canAsk} />
        </section>
      ) : (
        <section aria-label="New conversation" className="min-w-0 max-w-3xl">
          <PageHeader
            title="Assistant"
            description="Ask about your indexed code. Each answer shows the lines it rests on, and says what they don’t cover. Your conversations are private to you."
          />
          {repos.isPending && (
            <div role="status">
              <span className="sr-only">Loading your repositories…</span>
              <Skeleton className="h-44 rounded-lg" />
            </div>
          )}
          {repos.isError && <ErrorState onRetry={() => void repos.refetch()}>Couldn’t load your repositories.</ErrorState>}
          {repos.isSuccess && <NewConversation orgId={orgId} repos={repos.data} canAsk={canAsk} />}
        </section>
      )}
    </div>
  );
}
