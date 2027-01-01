"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { Building2, CreditCard, FolderGit2, GitPullRequest, KeyRound, Plug, UserRound, Users, Workflow, type LucideIcon } from "lucide-react";

import { useWorkspace } from "@/components/shell/workspace-provider";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { IconTile } from "@/components/ui/row";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { auditApi } from "@/lib/api";
import { actorLabel, describeAudit } from "@/lib/audit";
import { inDays } from "@/lib/days";
import { isAdmin } from "@/lib/roles";
import { accessToken } from "@/lib/supabase/token";

/** What an entry is about, by the first part of its action ("review.requested"). */
const ABOUT: Record<string, LucideIcon> = {
  org: Building2,
  member: UserRound,
  invitation: UserRound,
  team: Users,
  github: Plug,
  repository: FolderGit2,
  review: GitPullRequest,
  brief: GitPullRequest,
  ci_analysis: Workflow,
  ai: KeyRound,
  ai_key: KeyRound,
  billing: CreditCard,
};

/** Who did what, day by day. Admins and owners only: the API refuses everyone else, so we don't even ask. */
export function AuditLog({ orgId }: { orgId: string }) {
  const { org } = useWorkspace();
  const allowed = isAdmin(org?.role);

  const log = useInfiniteQuery({
    queryKey: ["org", orgId, "audit-log"],
    queryFn: async ({ pageParam }) => auditApi.list(await accessToken(), orgId, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next_before ?? undefined,
    enabled: allowed,
  });

  if (!allowed) return null;
  const days = inDays(log.data?.pages.flatMap((p) => p.items) ?? [], (e) => e.created_at);

  return (
    <Card className="min-w-0 xl:col-span-2">
      <CardHeader title="Audit log" className="px-5" description="Who did what in this workspace, newest first. Entries can’t be edited or deleted here." />
      {log.isPending && <SkeletonRows label="Loading the audit log…" className="border-t border-border" />}
      {log.isError && !log.data && (
        <ErrorState className="border-t border-border px-5 py-4" onRetry={() => log.refetch()}>
          Couldn’t load the audit log.
        </ErrorState>
      )}
      {log.isSuccess && days.length === 0 && <p className="border-t border-border px-5 py-4 text-sm text-muted-foreground">Nothing recorded yet.</p>}
      {days.map((day) => (
        <section key={day.key} aria-label={day.label} className="grid border-t border-border px-5 pb-1 pt-4 sm:grid-cols-[8.5rem_minmax(0,1fr)] sm:gap-x-4">
          <h4 className="mb-3 text-sm font-medium sm:mb-0 sm:pt-1.5">{day.label}</h4>
          <ol>
            {day.items.map((entry) => {
              const About = ABOUT[entry.action.split(".")[0]] ?? Building2;
              const at = new Date(entry.created_at);
              return (
                // The line runs from one entry to the next, and stops at the last of the day.
                <li
                  key={entry.id}
                  className="relative flex items-start gap-3 pb-3.5 text-sm before:absolute before:bottom-0 before:left-4 before:top-8 before:w-px before:bg-border last:before:hidden"
                >
                  <IconTile className="h-8 w-8">
                    <About className="h-4 w-4" />
                  </IconTile>
                  <p className="min-w-0 flex-1 pt-1.5 leading-5 wrap-anywhere">
                    <span className="font-medium">{actorLabel(entry)}</span> <span className="text-foreground/80">{describeAudit(entry)}</span>
                  </p>
                  <time
                    dateTime={entry.created_at}
                    title={entry.request_id ? `${at.toLocaleString()} · request ${entry.request_id}` : at.toLocaleString()}
                    className="figure shrink-0 pt-1.5 text-xs leading-5 text-muted-foreground"
                  >
                    {at.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}
                  </time>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
      {(log.hasNextPage || log.isFetchNextPageError) && (
        <div className="flex flex-wrap items-center gap-3 border-t border-border px-5 py-3">
          <Button size="sm" disabled={log.isFetchingNextPage} onClick={() => void log.fetchNextPage()}>
            {log.isFetchingNextPage ? "Loading…" : "Load older entries"}
          </Button>
          {log.isFetchNextPageError && <ErrorState>Couldn’t load older entries.</ErrorState>}
        </div>
      )}
    </Card>
  );
}
