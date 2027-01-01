"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Segmented } from "@/components/ui/segmented";
import { SkeletonRows } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/states";
import { ApiError, billingApi, type Billing, type BillingInterval, type OrgWithRole, type PlanName } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { loadPaddle } from "@/lib/paddle";
import { accessToken } from "@/lib/supabase/token";
import { cn } from "@/lib/utils";

type Limits = NonNullable<Billing["limits"]>;
type Paid = Exclude<PlanName, "free">;

const PLAN_LABEL: Record<PlanName, string> = { free: "Free", starter: "Starter", team: "Team" };
const RANK: Record<PlanName, number> = { free: 0, starter: 1, team: 2 };
const number = new Intl.NumberFormat("en-US");

const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

function StatusLine({ billing }: { billing: Billing }) {
  if (billing.plan === "free") return <span className="text-muted-foreground">No subscription</span>;
  if (billing.status === "past_due")
    return <Badge tone="warning">Payment failed: Paddle is retrying. Update the payment method.</Badge>;
  if (billing.cancel_at) return <Badge tone="warning">Ends on {formatDate(billing.cancel_at)}</Badge>;
  if (billing.renews_at)
    return (
      <span className="text-muted-foreground">
        Renews {billing.interval === "year" ? "yearly" : "monthly"} on {formatDate(billing.renews_at)}
      </span>
    );
  return null;
}

const MEASURES: readonly { label: string; used: keyof Billing["usage"]; limit: keyof Limits }[] = [
  { label: "Members", used: "members", limit: "members" },
  { label: "Indexed repositories", used: "repos", limit: "repos" },
  { label: "AI tokens today", used: "tokens_today", limit: "daily_tokens" },
  { label: "AI requests today", used: "requests_today", limit: "daily_requests" },
];

/** What is used, against the limits of one plan. Every gauge ends at the largest plan, so its marker moves when another plan is looked at. */
function Gauges({ usage, limits, plans }: { usage: Billing["usage"]; limits: Limits; plans: Billing["plans"] }) {
  return (
    <dl className="grid content-start gap-5">
      {MEASURES.map(({ label, used, limit }, i) => {
        const [have, most] = [usage[used], limits[limit]];
        const end = Math.max(have, most, 1, ...plans.map((p) => p.limits[limit]));
        const full = have >= most;
        return (
          <div key={label}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className={cn("figure", full && "text-danger")}>
                {number.format(have)} of {number.format(most)}
              </dd>
            </div>
            <div aria-hidden className="relative mt-2 h-2 overflow-x-clip rounded-full bg-foreground/8">
              <span className={cn("grow-across absolute inset-y-0 left-0 rounded-full", have > 0 && "min-w-1", full ? "bg-danger" : "bg-primary")} style={{ width: `${(have / end) * 100}%`, "--i": i * 2 } as React.CSSProperties} />
              <span className="limit absolute inset-0" style={{ translate: `${(most / end) * 100}%` }}>
                <span className="absolute -inset-y-1 -left-0.5 w-0.5 bg-foreground" />
              </span>
            </div>
          </div>
        );
      })}
    </dl>
  );
}

/** The workspace's plan and what it has used of it. Shows nothing on a server without billing. */
export function Plan({ org }: { org: OrgWithRole }) {
  const queryClient = useQueryClient();
  const [period, setPeriod] = useState<BillingInterval>("month");
  const [looked, setLooked] = useState<PlanName | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const key = ["billing", org.id];

  const billing = useQuery({
    queryKey: key,
    queryFn: async () => billingApi.get(await accessToken(), org.id),
  });

  const refreshSoon = () => {
    // Paddle confirms by webhook a few seconds after the checkout closes.
    setNotice("Payment received. Your plan updates in a few seconds.");
    for (const ms of [3000, 8000, 15000]) {
      setTimeout(() => queryClient.invalidateQueries({ queryKey: key }), ms);
    }
  };

  const upgrade = useMutation({
    mutationFn: async (plan: Paid) => {
      const data = billing.data!;
      if (!data.checkout) throw new Error("Checkout is not set up on the server.");
      const { transaction_id } = await billingApi.checkout(await accessToken(), org.id, plan, period);
      const paddle = await loadPaddle(data.checkout.environment, data.checkout.client_token, (event) => {
        if (event.name === "checkout.completed") refreshSoon();
      });
      paddle.Checkout.open({ transactionId: transaction_id });
    },
  });

  const change = useMutation({
    mutationFn: async (plan: Paid) =>
      billingApi.changePlan(await accessToken(), org.id, plan, period),
    onSuccess: () => refreshSoon(),
  });

  const portal = useMutation({
    mutationFn: async () => {
      const { url } = await billingApi.portal(await accessToken(), org.id);
      window.open(url, "_blank", "noopener,noreferrer");
    },
  });

  if (billing.isPending)
    return (
      <Card>
        <CardHeader title="Plan and billing" className="px-5" />
        <SkeletonRows label="Loading the plan…" rows={2} className="border-t border-border" />
      </Card>
    );
  if (billing.isError)
    return (
      <Card>
        <CardHeader title="Plan and billing" className="px-5" />
        <ErrorState className="border-t border-border px-5 py-4" onRetry={() => billing.refetch()}>
          {errorText(billing.error, "Could not load the plan.")}
        </ErrorState>
      </Card>
    );
  const data = billing.data;
  if (!data.enabled) return null; // billing is off on this server: no plans to show

  const subscribed = data.plan !== "free";
  const busy = upgrade.isPending || change.isPending;
  const failure = upgrade.error ?? change.error ?? portal.error;
  const seen = looked ?? data.plan;
  const limits = data.plans.find((p) => p.name === seen)?.limits ?? data.limits;

  return (
    <Card>
      <CardHeader
        title="Plan and billing"
        className="px-5"
        description="Payments are handled by Paddle, our reseller. DevPilot never sees card details."
        action={
          subscribed && data.can_manage ? (
            <Button size="sm" onClick={() => portal.mutate()} disabled={portal.isPending}>
              {portal.isPending ? "Opening…" : "Manage billing"}
            </Button>
          ) : undefined
        }
      />
      <div className="grid gap-x-10 gap-y-7 border-t border-border px-5 py-5 lg:grid-cols-2">
        <section aria-label="Usage">
          <div className="mb-5 flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <h4 aria-live="polite" className="text-lg font-medium">
              {seen === data.plan ? `${PLAN_LABEL[seen]} plan` : `Your use on the ${PLAN_LABEL[seen]} plan`}
            </h4>
            {seen === data.plan && <StatusLine billing={data} />}
          </div>
          {limits && <Gauges usage={data.usage} limits={limits} plans={data.plans} />}
        </section>

        <section aria-label="Plans">
          <div className="mb-3 flex min-h-9 flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">Look at a plan to see your use on it.</p>
            {data.can_manage && (
              <Segmented
                label="Billing period"
                options={[
                  { value: "month", label: "Monthly" },
                  { value: "year", label: "Yearly" },
                ]}
                value={period}
                onChange={setPeriod}
              />
            )}
          </div>
          <ul className="divide-y divide-border rounded-md border border-border" onPointerLeave={(e) => e.pointerType === "mouse" && setLooked(null)}>
            {data.plans.map((p) => {
              const current = p.name === data.plan;
              const paid = p.name !== "free";
              let action: React.ReactNode = null;
              if (current) action = <Badge>Current</Badge>;
              else if (paid && data.can_manage && p.available) {
                const plan = p.name as Paid;
                const label = !subscribed || RANK[plan] > RANK[data.plan] ? "Upgrade" : "Switch";
                action = (
                  <Button
                    size="sm"
                    aria-label={`${label} to ${PLAN_LABEL[plan]}`}
                    disabled={busy || data.status === "past_due" || (!subscribed && !data.checkout)}
                    onClick={() => (subscribed ? change.mutate(plan) : upgrade.mutate(plan))}
                  >
                    {label}
                  </Button>
                );
              }
              return (
                <li
                  key={p.name}
                  onPointerEnter={(e) => e.pointerType === "mouse" && setLooked(p.name)}
                  className={cn("relative flex items-center gap-3 pr-4 transition-colors", seen === p.name && "bg-foreground/[0.045]")}
                >
                  <button
                    type="button"
                    aria-pressed={seen === p.name}
                    aria-label={`See your use on the ${PLAN_LABEL[p.name]} plan`}
                    onClick={() => setLooked(p.name)}
                    onFocus={() => setLooked(p.name)}
                    onBlur={() => setLooked(null)}
                    className="min-w-0 flex-1 rounded-md px-4 py-3 text-left focus-visible:-outline-offset-2"
                  >
                    <span className="block text-sm font-medium">{PLAN_LABEL[p.name]}</span>
                    {p.price_label !== PLAN_LABEL[p.name] && <span className="mt-0.5 block text-xs text-muted-foreground">{p.price_label}</span>}
                    <span className="figure mt-1 block text-xs text-muted-foreground">
                      {number.format(p.limits.members)} members, {number.format(p.limits.repos)} {p.limits.repos === 1 ? "repository" : "repositories"},{" "}
                      {number.format(p.limits.daily_tokens)} AI tokens a day
                    </span>
                  </button>
                  {action}
                </li>
              );
            })}
          </ul>
          {subscribed && data.can_manage && (
            <p className="mt-3 text-xs text-muted-foreground">
              Switching plans is charged or credited right away for the rest of the period. To cancel, use Manage billing: the plan stays until the end of the
              paid period.
            </p>
          )}
          {!data.can_manage && <p className="mt-3 text-xs text-muted-foreground">Only admins and owners can change the plan.</p>}
          <p role="status" className="mt-3 text-xs text-success empty:hidden">
            {notice}
          </p>
          {failure && <ErrorState className="mt-3">{errorText(failure, "That didn’t work. Nothing was charged; try again.")}</ErrorState>}
        </section>
      </div>
    </Card>
  );
}
