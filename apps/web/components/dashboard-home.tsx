"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { ReadFirst } from "@/components/dashboard/read-first";
import { PageHeader } from "@/components/page-header";
import { useWorkspace } from "@/components/shell/workspace-provider";
import { buttonVariants } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { Card, CardHeader } from "@/components/ui/card";
import { Row, ROW_LINK, RowLink } from "@/components/ui/row";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { aiApi, ApiError, authedApi, dashboardApi, type DashboardData } from "@/lib/api";
import { config } from "@/lib/config";
import { ago } from "@/lib/format";
import { accessToken } from "@/lib/supabase/token";
import { cn } from "@/lib/utils";

const RANGES = [7, 14, 30] as const;
const fmt = new Intl.NumberFormat();
const CHART_MS = 450;
const CHART_COLORS = { commits: "hsl(var(--primary))", prs: "hsl(var(--border-strong))", calls: "hsl(var(--primary))" };

interface Figure {
  label: string;
  value: number;
  hint: string;
  href: string;
  tone?: string;
}

/** One figure of the summary strip, leading to the page behind it. The strip draws the dividers. */
function FigureCell({ label, value, hint, href, tone }: Figure) {
  return (
    <Link href={href} className="group relative flex flex-col bg-card px-4 pb-4 xl:px-5 pt-4 transition-colors hover:bg-foreground/[0.035] focus-visible:-outline-offset-2">
      <span className="text-[0.8125rem] font-medium text-muted-foreground group-hover:text-foreground">{label}</span>
      <span className={cn("mt-2 text-[2.25rem] font-light leading-none tracking-[-0.02em] tabular-nums", tone)}>{fmt.format(value)}</span>
      <span className="mt-2 text-xs text-muted-foreground">{hint}</span>
    </Link>
  );
}

function greeting(hour: number): string {
  if (hour < 5) return "Good night";
  if (hour < 12) return "Good morning";
  return hour < 18 ? "Good afternoon" : "Good evening";
}

function ListCard({
  title,
  description,
  empty,
  viewAllHref,
  children,
  isEmpty,
}: {
  title: string;
  description: string;
  empty: string;
  viewAllHref: string | null;
  isEmpty: boolean;
  children: React.ReactNode;
}) {
  return (
    <Card>
      <CardHeader
        title={title}
        description={description}
        action={
          viewAllHref ? (
            <Link href={viewAllHref} className="shrink-0 text-xs text-primary hover:underline">
              View all
            </Link>
          ) : undefined
        }
      />
      {isEmpty ? (
        <p className="px-4 py-6 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="divide-y divide-border border-t border-border">{children}</ul>
      )}
    </Card>
  );
}

/** Title and time on one line, where it is and how it stands below. Long names are cut, never wrapped, so every row has one height. */
function CompactRow({ title, time, where, status, tone }: { title: React.ReactNode; time: string; where: string; status: string; tone?: "danger" }) {
  return (
    <Row className="block py-2.5 text-sm">
      <span className="flex items-baseline justify-between gap-3">
        <span className="truncate">{title}</span>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{time}</span>
      </span>
      <span className="mt-0.5 flex items-baseline justify-between gap-3 text-xs">
        <span className="truncate text-muted-foreground">{where}</span>
        <span className={cn("shrink-0", tone === "danger" ? "font-medium text-danger" : "text-muted-foreground")}>{status}</span>
      </span>
    </Row>
  );
}

function reviewStatus(review: DashboardData["recent_reviews"][number]): string {
  if (review.status === "failed" || review.status === "cancelled") return review.status;
  if (review.status !== "ready") return "in progress";
  if (review.read_nothing && review.open_findings === 0) return "not reviewed (no file it could read)";
  if (review.serious_findings > 0) return `${review.serious_findings} of ${review.open_findings} serious`;
  return `${review.open_findings} open ${review.open_findings === 1 ? "finding" : "findings"}`;
}

function GuideLink() {
  return (
    <a
      href={config.guideUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="text-sm text-primary underline underline-offset-2"
    >
      Read the getting started guide
    </a>
  );
}

function CreateWorkspace() {
  const queryClient = useQueryClient();
  const { select } = useWorkspace();
  const [name, setName] = useState("");
  const create = useMutation({
    mutationFn: async (orgName: string) => authedApi.createOrg(await accessToken(), orgName),
    onSuccess: async (org) => {
      await queryClient.invalidateQueries({ queryKey: ["me"] });
      select(org.id);
    },
  });
  return (
    <Card className="mx-auto max-w-lg p-6">
      <h2 className="text-lg font-semibold">Create your first workspace</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        A workspace holds your team, your connected GitHub repositories and everything the AI does
        with them.
      </p>
      <form
        className="mt-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim().length >= 2) create.mutate(name.trim());
        }}
      >
        <label htmlFor="first-workspace" className="sr-only">
          Workspace name
        </label>
        <Input
          id="first-workspace"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={80}
          placeholder="Workspace name"
          className="flex-1"
        />
        <button
          type="submit"
          disabled={create.isPending || name.trim().length < 2}
          className={buttonVariants({ variant: "primary" })}
        >
          {create.isPending ? "Creating…" : "Create"}
        </button>
      </form>
      {create.isError && (
        <ErrorState className="mt-2">{create.error instanceof Error ? create.error.message : "Could not create it."}</ErrorState>
      )}
      <p className="mt-4">
        <GuideLink />
      </p>
    </Card>
  );
}

function ActivityChart({ data }: { data: DashboardData }) {
  const rows = data.activity.map((d) => ({ ...d, label: d.day.slice(5) }));
  const empty = rows.every((r) => r.commits === 0 && r.pull_requests_opened === 0);
  return (
    <Card>
      <CardHeader title="Repository activity" description="Commits and pull requests opened per day (UTC)" />
      {empty ? (
        <p className="px-4 py-10 text-sm text-muted-foreground">
          No commits or pull requests in the last {data.days} days. Sync GitHub if you expected some.
        </p>
      ) : (
        <div className="h-64 px-2 py-3" role="img" aria-label="Bar chart of commits and pull requests per day">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} barCategoryGap="14%" maxBarSize={30}>
              <CartesianGrid stroke="hsl(var(--border))" strokeDasharray="3 4" vertical={false} />
              <XAxis dataKey="label" stroke="hsl(var(--muted-foreground))" tickLine={false} axisLine={false} fontSize={11} />
              <YAxis allowDecimals={false} stroke="hsl(var(--muted-foreground))" tickLine={false} axisLine={false} fontSize={11} width={28} />
              <Tooltip
                cursor={{ fill: "hsl(var(--muted))" }}
                contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 8, boxShadow: "0 4px 16px hsl(var(--foreground) / 0.08)" }}
                labelStyle={{ color: "hsl(var(--foreground))" }}
              />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey="commits" name="Commits" fill={CHART_COLORS.commits} animationDuration={CHART_MS} radius={[3, 3, 0, 0]} />
              <Bar dataKey="pull_requests_opened" name="PRs opened" fill={CHART_COLORS.prs} animationDuration={CHART_MS} radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}

function AiCallsChart({ orgId, days }: { orgId: string; days: number }) {
  const usage = useQuery({
    queryKey: ["org", orgId, "ai-usage", days],
    queryFn: async () => aiApi.usage(await accessToken(), orgId, days),
  });
  const rows = (usage.data?.by_day ?? []).map((d) => ({ ...d, label: d.day.slice(5) }));
  const empty = rows.every((r) => r.provider_calls === 0);
  return (
    <Card>
      <CardHeader title="AI provider calls" description="Requests sent to the AI provider per day, retries included" />
      {usage.isPending ? (
        <LoadingState className="px-4 py-10">Loading…</LoadingState>
      ) : usage.isError ? (
        <ErrorState className="px-4 py-10">Couldn’t load AI usage.</ErrorState>
      ) : empty ? (
        <p className="px-4 py-10 text-sm text-muted-foreground">No AI requests in the last {days} days.</p>
      ) : (
        <div className="h-64 px-2 py-3" role="img" aria-label="Bar chart of AI provider calls per day">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={rows} barCategoryGap="14%" maxBarSize={30}>
              <CartesianGrid stroke="hsl(var(--border))" strokeDasharray="3 4" vertical={false} />
              <XAxis dataKey="label" stroke="hsl(var(--muted-foreground))" tickLine={false} axisLine={false} fontSize={11} />
              <YAxis allowDecimals={false} stroke="hsl(var(--muted-foreground))" tickLine={false} axisLine={false} fontSize={11} width={28} />
              <Tooltip
                cursor={{ fill: "hsl(var(--muted))" }}
                contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 8, boxShadow: "0 4px 16px hsl(var(--foreground) / 0.08)" }}
                labelStyle={{ color: "hsl(var(--foreground))" }}
              />
              <Bar dataKey="provider_calls" name="Calls" fill={CHART_COLORS.calls} animationDuration={CHART_MS} radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}

function figures({ days, stats }: DashboardData): Figure[] {
  const period = `last ${days} days`;
  return [
    { label: "Open pull requests", value: stats.open_pull_requests, hint: "in all repositories", href: "/code-reviews" },
    { label: "Open issues", value: stats.open_issues, hint: "in all repositories", href: "/repositories" },
    { label: "AI reviews", value: stats.reviews_completed, hint: period, href: "/code-reviews" },
    { label: "CI analyses", value: stats.ci_analyses_completed, hint: period, href: "/ci-cd" },
    { label: "Failed CI runs", value: stats.failed_runs, hint: period, href: "/ci-cd", tone: stats.failed_runs > 0 ? "text-danger" : undefined },
  ];
}

export function DashboardHome() {
  const { me, org } = useWorkspace();
  const [days, setDays] = useState<(typeof RANGES)[number]>(14);

  const dash = useQuery({
    queryKey: ["org", org?.id, "dashboard", days],
    queryFn: async () => dashboardApi.get(await accessToken(), org!.id, days),
    enabled: !!org,
  });

  const first = (me.user.display_name || me.user.email.split("@")[0]).split(" ")[0];
  if (!org) {
    return (
      <>
        <PageHeader title={`Welcome, ${first}`} description="Let’s set up your first workspace." />
        <CreateWorkspace />
      </>
    );
  }

  const data = dash.data;
  return (
    <>
      <PageHeader
        title={`${greeting(new Date().getHours())}, ${first}`}
        description={data?.github_connected ? `${org.name} · ${data.stats.repositories} ${data.stats.repositories === 1 ? "repository" : "repositories"} · GitHub synced ${ago(data.last_synced_at)}` : org.name}
        actions={
          <Segmented
            label="Time period"
            value={days}
            onChange={setDays}
            options={RANGES.map((r) => ({ value: r, label: `${r} days` }))}
          />
        }
      />

      {dash.isPending && (
        <div className="space-y-5">
          <LoadingState className="sr-only">Loading your dashboard…</LoadingState>
          <Skeleton className="h-60 rounded-lg" />
          <Skeleton className="h-28 rounded-lg" />
          <Skeleton className="h-72 rounded-lg" />
        </div>
      )}
      {dash.isError && (
        <ErrorState onRetry={() => dash.refetch()}>
          {dash.error instanceof ApiError ? dash.error.message : "Couldn’t load the dashboard."}
        </ErrorState>
      )}

      {data && !data.github_connected && (
        <EmptyState
          title="Connect GitHub to get started"
          action={
            <div className="flex flex-col items-center gap-3">
              <Link href="/integrations" className={buttonVariants({ variant: "primary" })}>
                Connect GitHub
              </Link>
              <GuideLink />
            </div>
          }
        >
          DevPilot reads your repositories, pull requests, issues and CI runs (read-only), then the AI can review pull requests, explain failed builds and answer questions about your code.
        </EmptyState>
      )}

      {data && data.github_connected && (
        <div className="space-y-5">
          <section aria-label="What to read first">
            <ReadFirst orgId={org.id} openPulls={data.stats.open_pull_requests} />
          </section>

          <section
            aria-label="Summary"
            className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border shadow-panel *:last:max-lg:col-span-full lg:grid-cols-5"
          >
            {figures(data).map((figure) => (
              <FigureCell key={figure.label} {...figure} />
            ))}
          </section>

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-[1.6fr_1fr]">
            <ActivityChart data={data} />
            <AiCallsChart orgId={org.id} days={days} />
          </div>

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
            <ListCard
              title="Recent AI reviews"
              description="Latest pull request reviews"
              empty="No AI reviews yet. Open Code Reviews and review a pull request."
              viewAllHref={"/code-reviews"}
              isEmpty={data.recent_reviews.length === 0}
            >
              {data.recent_reviews.map((r) => (
                <CompactRow
                  key={r.id}
                  title={<RowLink href={`/code-reviews/${r.pull_request_id}`}>{r.title}</RowLink>}
                  time={r.finished_at ? ago(r.finished_at) : ""}
                  where={`${r.repository} #${r.number}`}
                  status={reviewStatus(r)}
                  tone={r.serious_findings > 0 || r.status === "failed" ? "danger" : undefined}
                />
              ))}
            </ListCard>

            <ListCard
              title="Failed CI runs"
              description="Latest failed or timed-out workflow runs"
              empty="No failed runs. Nice."
              viewAllHref={"/ci-cd"}
              isEmpty={data.recent_failed_runs.length === 0}
            >
              {data.recent_failed_runs.map((run) => (
                <CompactRow
                  key={run.id}
                  title={<RowLink href={`/ci-cd/${run.id}`}>{run.name ?? "Workflow"}</RowLink>}
                  time={ago(run.updated_at)}
                  where={`${run.repository} · ${run.branch ?? "unknown branch"}`}
                  status={run.analysis_status === "ready" ? "Explained" : (run.conclusion ?? "failed").replaceAll("_", " ")}
                  tone={run.analysis_status === "ready" ? undefined : "danger"}
                />
              ))}
            </ListCard>

            <ListCard
              title="Open issues"
              description="Most recently updated"
              empty="No open issues."
              viewAllHref={null}
              isEmpty={data.open_issues.length === 0}
            >
              {data.open_issues.map((issue) => (
                <CompactRow
                  key={issue.id}
                  title={
                    issue.html_url ? (
                      <a href={issue.html_url} target="_blank" rel="noopener noreferrer" className={ROW_LINK}>
                        {issue.title}
                      </a>
                    ) : (
                      <span className="font-medium">{issue.title}</span>
                    )
                  }
                  time={ago(issue.updated_at)}
                  where={`${issue.repository} #${issue.number} · ${issue.author ?? "unknown"}`}
                  status={`${issue.comments} ${issue.comments === 1 ? "comment" : "comments"}`}
                />
              ))}
            </ListCard>
          </div>
        </div>
      )}
    </>
  );
}
