"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowRight, CircleCheck, CircleDashed, RefreshCw, TriangleAlert, Workflow, X } from "lucide-react";
import Link from "next/link";

import { Avatar } from "@/components/ui/avatar";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { IconTile, Row, RowLink } from "@/components/ui/row";
import { Skeleton, SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { type Finding, orgApi, reviewApi } from "@/lib/api";
import { type Attention, whatNeedsYou } from "@/lib/attention";
import { ago } from "@/lib/format";
import type { Tone } from "@/lib/labels";
import { accessToken } from "@/lib/supabase/token";
import { cn } from "@/lib/utils";

const LOOKED_AT = 100; // the most the API gives at once
const SHOWN = 5; // after the first

const KIND: Record<Attention["kind"], { icon: typeof X; tone: Tone; action: string; why?: string }> = {
  findings: { icon: TriangleAlert, tone: "danger", action: "Read the findings" },
  ci: { icon: Workflow, tone: "danger", action: "See the failed runs", why: "While the default branch fails, a new failure is hard to tell from the old one." },
  "review-failed": { icon: X, tone: "warning", action: "Open the review", why: "Nothing has been checked yet. The review page says what went wrong." },
  changed: { icon: RefreshCw, tone: "warning", action: "Open the review", why: "The findings are about an older version of this change." },
  unreviewed: { icon: CircleDashed, tone: "neutral", action: "Open the pull request", why: "No review has looked at this change yet." },
};

/** The open finding to show first: critical before high, otherwise in the review's own order. */
export function worstFinding(findings: Finding[]): Finding | undefined {
  const open = findings.filter((finding) => finding.status === "open");
  return open.find((finding) => finding.severity === "critical") ?? open.find((finding) => finding.severity === "high");
}

/** What the review found, in its own words. Shares the review page's cache entry. If it can't be loaded, the card stands without it. */
function WorstFinding({ orgId, prId }: { orgId: string; prId: string }) {
  const review = useQuery({
    queryKey: ["org", orgId, "review", prId],
    queryFn: async () => reviewApi.get(await accessToken(), orgId, prId),
  });
  if (review.isPending) return <Skeleton className="h-32" />;
  const finding = worstFinding(review.data?.findings ?? []);
  if (!finding) return null;
  const { start_line: start, end_line: end } = finding;
  const lines = start === 0 ? "" : end > start ? `:${start}-${end}` : `:${start}`;
  return (
    <div className="arrive rounded-md bg-foreground/[0.06] p-4">
      <p className="font-medium leading-snug">{finding.title}</p>
      <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-muted-foreground">{finding.explanation}</p>
      <p className="mt-3 truncate font-mono text-xs text-primary">
        {finding.file}
        {lines}
      </p>
    </div>
  );
}

function Meta({ item }: { item: Attention }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      {item.pull?.author && <Avatar name={item.pull.author} className="h-4 w-4 text-[0.5rem]" />}
      <span className="truncate">
        {item.where} · {ago(item.updatedAt)}
      </span>
    </span>
  );
}

/** The first thing to look at, as a slab of ink like the ones on the home page. */
function First({ item, orgId }: { item: Attention; orgId: string }) {
  const { icon: Icon, action, why } = KIND[item.kind];
  return (
    <article className="sidebar-ink slab mb-[7px] flex min-w-0 dark:ring-1 dark:ring-border flex-col justify-between gap-6 rounded-lg bg-sidebar p-6 lg:p-7">
      <div>
        <p className="inline-flex items-center gap-1.5 rounded-sm bg-warning/15 px-2 py-1 text-xs font-medium text-warning">Read first</p>
        <h3 className="mt-4 text-xl font-medium leading-snug tracking-[-0.01em] lg:text-2xl">{item.title}</h3>
        <div className="mt-2.5">
          <Meta item={item} />
        </div>
      </div>
      {item.kind === "findings" ? <WorstFinding orgId={orgId} prId={item.id} /> : <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">{why}</p>}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="flex items-center gap-2 text-sm">
          <Icon aria-hidden className={cn("h-4 w-4", KIND[item.kind].tone === "danger" ? "text-danger" : "text-warning")} />
          {item.reason}
        </p>
        <Link href={item.href} className={buttonVariants({ variant: "primary" })}>
          {action}
          <ArrowRight aria-hidden className="h-4 w-4" />
        </Link>
      </div>
    </article>
  );
}

/** What needs a look, most pressing first. No AI decides the order (lib/attention.ts). */
export function ReadFirst({ orgId, openPulls }: { orgId: string; openPulls: number }) {
  const pulls = useQuery({
    queryKey: ["org", orgId, "pull-requests", "needs-you"],
    queryFn: async () => reviewApi.list(await accessToken(), orgId, "open", { limit: LOOKED_AT }),
  });
  const repos = useQuery({
    queryKey: ["org", orgId, "repos"],
    queryFn: async () => orgApi.repos(await accessToken(), orgId),
  });

  if (pulls.isError || repos.isError)
    return (
      <ErrorState
        onRetry={() => {
          void pulls.refetch();
          void repos.refetch();
        }}
      >
        Couldn’t work out what to read first.
      </ErrorState>
    );
  if (pulls.isPending || repos.isPending)
    return (
      <div className="grid gap-5 lg:grid-cols-2">
        <Skeleton className="h-60 rounded-lg" />
        <Card>
          <SkeletonRows label="Working out what to read first…" rows={4} />
        </Card>
      </div>
    );

  const [first, ...rest] = whatNeedsYou(pulls.data, repos.data);
  const partly = openPulls > LOOKED_AT ? ` Looked at the ${LOOKED_AT} most recently updated pull requests.` : "";
  if (!first)
    return (
      <Card className="flex items-center gap-4 p-6">
        <IconTile className="h-11 w-11">
          <CircleCheck className="h-5 w-5" />
        </IconTile>
        <div>
          <p className="font-medium">Nothing is waiting for you</p>
          <p className="mt-0.5 text-sm text-muted-foreground">
            No serious finding is open, no default branch fails and every open pull request has a review. That doesn’t make them safe to merge.{partly}
          </p>
        </div>
      </Card>
    );
  return (
    <div className={cn("grid grid-cols-1 gap-5", rest.length > 0 && "lg:grid-cols-2")}>
      <First item={first} orgId={orgId} />
      {rest.length > 0 && (
        <Card className="flex min-w-0 flex-col">
          <CardHeader
            title="Then"
            description={`In this order, by fixed rules.${partly}`}
            action={
              <Link href="/code-reviews" className="text-xs font-medium text-primary hover:underline">
                {rest.length > SHOWN ? `${rest.length - SHOWN} more` : "All pull requests"}
              </Link>
            }
          />
          <ol className="flex flex-1 flex-col divide-y divide-border border-t border-border">
            {rest.slice(0, SHOWN).map((item) => {
              const { icon: Icon, tone } = KIND[item.kind];
              return (
                <Row key={`${item.kind}-${item.id}`} className="flex-1 py-2.5 xl:flex-nowrap">
                  <IconTile tone={tone} className="h-8 w-8">
                    <Icon className="h-4 w-4" />
                  </IconTile>
                  <div className="min-w-0 flex-1">
                    <RowLink href={item.href} className="block truncate text-sm">
                      {item.title}
                    </RowLink>
                    <Meta item={item} />
                  </div>
                  <span className="-mt-1.5 basis-full pl-12 text-xs text-muted-foreground xl:mt-0 xl:shrink-0 xl:basis-auto xl:pl-0">{item.reason}</span>
                </Row>
              );
            })}
          </ol>
        </Card>
      )}
    </div>
  );
}
