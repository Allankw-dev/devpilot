"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";

import { AiAllowance, AiSpending } from "@/components/analytics/ai-spending";
import { DayTable } from "@/components/analytics/day-table";
import { Findings } from "@/components/analytics/findings";
import { Recorder } from "@/components/analytics/recorder";
import { PageHeader } from "@/components/page-header";
import { useWorkspace } from "@/components/shell/workspace-provider";
import { buttonVariants } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { Slab } from "@/components/ui/slab";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { WithAside } from "@/components/ui/with-aside";
import { isQuiet, joinDays } from "@/lib/analytics";
import { aiApi, analyticsApi, ApiError } from "@/lib/api";
import { accessToken } from "@/lib/supabase/token";
import { useNow } from "@/lib/use-now";
import { cn } from "@/lib/utils";

const RANGES = [7, 14, 30, 90].map((value) => ({ value, label: `${value} days` }));
const LONGEST = 90;
/** Heights of the bars that stand in for the drawing while it loads. */
const WAITING = [30, 55, 40, 75, 60, 25, 20, 50, 80, 65, 45, 90, 35, 25, 60, 70, 40, 85, 55, 30];

const said = (error: unknown, otherwise: string) => (error instanceof ApiError ? error.message : otherwise);

export function AnalyticsPage() {
  const { org } = useWorkspace();
  const orgId = org?.id ?? "";
  const [days, setDays] = useState(30);
  const now = useNow();
  // Another workspace's numbers must never stand in for this one's, not even while they load.
  const sameWorkspace = <T,>(previous: T | undefined, query: { queryKey: readonly unknown[] } | undefined) =>
    query?.queryKey[1] === orgId ? keepPreviousData(previous) : undefined;
  const activity = useQuery({
    queryKey: ["org", orgId, "analytics", days],
    queryFn: async () => analyticsApi.get(await accessToken(), orgId, days),
    enabled: !!org,
    placeholderData: sameWorkspace,
  });
  const usage = useQuery({
    queryKey: ["org", orgId, "ai-usage", days],
    queryFn: async () => aiApi.usage(await accessToken(), orgId, days),
    enabled: !!org,
    placeholderData: sameWorkspace,
  });

  if (!org) {
    return (
      <>
        <PageHeader title="Analytics" />
        <p className="text-sm text-muted-foreground">Create a workspace on the dashboard first.</p>
      </>
    );
  }

  const data = activity.data;
  // While a new period loads, one report can arrive before the other: never draw 7 days of one beside 30 of the other.
  const used = usage.data && usage.data.days === data?.days ? usage.data : undefined;
  const byDay = data && joinDays(data, used);
  const changing = activity.isPlaceholderData || usage.isPlaceholderData;
  const quiet = byDay !== undefined && !usage.isError && used !== undefined && byDay.every(isQuiet);
  const aiNote = usage.isError ? (
    <ErrorState onRetry={() => void usage.refetch()}>{said(usage.error, "Couldn’t load the AI numbers.")}</ErrorState>
  ) : (
    <LoadingState>Loading the AI numbers…</LoadingState>
  );

  return (
    <>
      <PageHeader
        title="Analytics"
        description="What CI and the AI did in this workspace, day by day."
        actions={<Segmented label="Time period" options={RANGES} value={days} onChange={setDays} />}
      />
      {activity.isPending && <Waiting />}
      {activity.isError && !data && <ErrorState onRetry={() => void activity.refetch()}>{said(activity.error, "Couldn’t load analytics.")}</ErrorState>}
      {activity.isError && data && (
        <ErrorState className="mb-4" onRetry={() => void activity.refetch()}>
          {said(activity.error, "Couldn’t load analytics.")} Showing {data.days} days instead.
        </ErrorState>
      )}

      {data && byDay && (
        <div aria-busy={changing} className={cn("transition-opacity duration-(--time-quick)", changing && "opacity-60")}>
          {quiet ? (
            <EmptyState
              title={`Nothing happened in the last ${data.days} days`}
              action={
                data.days < LONGEST ? (
                  <button type="button" onClick={() => setDays(LONGEST)} className={buttonVariants({ variant: "primary" })}>
                    Look at {LONGEST} days
                  </button>
                ) : (
                  <Link href="/repositories" className={buttonVariants({ variant: "primary" })}>
                    Go to repositories
                  </Link>
                )
              }
            >
              CI runs, reviews and AI calls show up here, on the day they happened, once a repository is connected.
            </EmptyState>
          ) : (
            <div className="flex flex-col gap-6">
              <Recorder key={`${orgId}-${data.days}`} days={byDay} aiNote={aiNote} />
              {used ? (
                <WithAside label="AI allowance" aside={<AiAllowance usage={used} activity={data} now={now} />}>
                  <AiSpending usage={used} />
                  <Findings activity={data} />
                  <DayTable days={byDay} />
                </WithAside>
              ) : (
                <>
                  <Findings activity={data} />
                  <DayTable days={byDay} />
                </>
              )}
            </div>
          )}
          <p className="mt-6 max-w-[80ch] text-xs text-muted-foreground">
            These count activity in this workspace. They are not a measure of developer productivity. AI calls are the ones made through DevPilot; your provider counts for each model and
            may start its day at another time.
          </p>
        </div>
      )}
    </>
  );
}

function Waiting() {
  return (
    <div role="status">
      <span className="sr-only">Loading analytics…</span>
      <Slab>
        <div className="px-5 py-4 sm:px-6">
          <Skeleton className="h-6 w-44" />
        </div>
        {[0, 1, 2, 3].map((track) => (
          <div key={track} className="grid gap-x-6 border-t border-border px-5 py-4 sm:px-6 md:grid-cols-[13rem_minmax(0,1fr)]">
            <div className="space-y-2.5">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="h-8 w-28" />
              <Skeleton className="h-3 w-36" />
            </div>
            <div className="flex h-20 items-end gap-1.5 max-md:mt-3">
              {WAITING.map((_, i) => (
                <span key={i} className="flex-1" style={{ height: `${WAITING[(i + track * 7) % WAITING.length]}%` }}>
                  <Skeleton className="h-full rounded-sm" />
                </span>
              ))}
            </div>
          </div>
        ))}
        <div className="h-11 border-t border-border" />
      </Slab>
    </div>
  );
}
