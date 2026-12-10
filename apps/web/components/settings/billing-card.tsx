"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { useWorkspace } from "@/components/shell/workspace-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Segmented } from "@/components/ui/segmented";
import { ErrorState, LoadingState } from "@/components/ui/states";
import { ApiError, billingApi, type Billing, type BillingInterval, type PlanName } from "@/lib/api";
import { loadPaddle } from "@/lib/paddle";
import { accessToken } from "@/lib/supabase/token";

const PLAN_LABEL: Record<PlanName, string> = { free: "Free", starter: "Starter", team: "Team" };
const RANK: Record<PlanName, number> = { free: 0, starter: 1, team: 2 };
const number = new Intl.NumberFormat("en-US");

const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

function day(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function StatusLine({ billing }: { billing: Billing }) {
  if (billing.plan === "free") return <span className="text-muted-foreground">No subscription</span>;
  if (billing.status === "past_due")
    return <Badge tone="warning">Payment failed: Paddle is retrying. Update the payment method.</Badge>;
  if (billing.cancel_at) return <Badge tone="warning">Ends on {day(billing.cancel_at)}</Badge>;
  if (billing.renews_at)
    return (
      <span className="text-muted-foreground">
        Renews {billing.interval === "year" ? "yearly" : "monthly"} on {day(billing.renews_at)}
      </span>
    );
  return null;
}

function Usage({ billing }: { billing: Billing }) {
  const limits = billing.limits;
  if (!limits) return null;
  const rows: [string, number, number][] = [
    ["Members", billing.usage.members, limits.members],
    ["Indexed repositories", billing.usage.repos, limits.repos],
    ["AI tokens today", billing.usage.tokens_today, limits.daily_tokens],
    ["AI requests today", billing.usage.requests_today, limits.daily_requests],
  ];
  return (
    <table className="w-full text-sm">
      <caption className="sr-only">Usage against the plan</caption>
      <tbody>
        {rows.map(([label, used, limit]) => (
          <tr key={label} className="border-b border-border last:border-0">
            <th scope="row" className="py-1.5 text-left font-normal text-muted-foreground">
              {label}
            </th>
            <td className={used >= limit ? "py-1.5 text-right text-danger" : "py-1.5 text-right"}>
              {number.format(used)} of {number.format(limit)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function BillingCard() {
  const { org } = useWorkspace();
  const queryClient = useQueryClient();
  const [period, setPeriod] = useState<BillingInterval>("month");
  const [notice, setNotice] = useState<string | null>(null);
  const key = ["billing", org?.id];

  const billing = useQuery({
    queryKey: key,
    queryFn: async () => billingApi.get(await accessToken(), org!.id),
    enabled: Boolean(org),
  });

  const refreshSoon = () => {
    // Paddle confirms by webhook a few seconds after the checkout closes.
    setNotice("Payment received. Your plan updates in a few seconds.");
    for (const ms of [3000, 8000, 15000]) {
      setTimeout(() => queryClient.invalidateQueries({ queryKey: key }), ms);
    }
  };

  const upgrade = useMutation({
    mutationFn: async (plan: Exclude<PlanName, "free">) => {
      const data = billing.data!;
      if (!data.checkout) throw new Error("Checkout is not set up on the server.");
      const { transaction_id } = await billingApi.checkout(await accessToken(), org!.id, plan, period);
      const paddle = await loadPaddle(data.checkout.environment, data.checkout.client_token, (event) => {
        if (event.name === "checkout.completed") refreshSoon();
      });
      paddle.Checkout.open({ transactionId: transaction_id });
    },
  });

  const change = useMutation({
    mutationFn: async (plan: Exclude<PlanName, "free">) =>
      billingApi.changePlan(await accessToken(), org!.id, plan, period),
    onSuccess: () => refreshSoon(),
  });

  const portal = useMutation({
    mutationFn: async () => {
      const { url } = await billingApi.portal(await accessToken(), org!.id);
      window.open(url, "_blank", "noopener,noreferrer");
    },
  });

  if (!org) return null;
  if (billing.isPending) return <LoadingState>Loading the plan…</LoadingState>;
  if (billing.isError)
    return <ErrorState onRetry={() => billing.refetch()}>{errorText(billing.error, "Could not load the plan.")}</ErrorState>;
  const data = billing.data;
  if (!data.enabled) return null; // billing is off on this server: no plans to show

  const subscribed = data.plan !== "free";
  const busy = upgrade.isPending || change.isPending;
  const failure = upgrade.error ?? change.error ?? portal.error;

  return (
    <Card>
      <CardHeader
        title="Plan and billing"
        description="Payments are handled by Paddle, our reseller. DevPilot never sees card details."
        action={
          subscribed && data.can_manage ? (
            <Button size="sm" onClick={() => portal.mutate()} disabled={portal.isPending}>
              {portal.isPending ? "Opening…" : "Manage billing"}
            </Button>
          ) : undefined
        }
      />
      <div className="space-y-4 px-4 py-4 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{PLAN_LABEL[data.plan]} plan</span>
          <StatusLine billing={data} />
        </div>
        <Usage billing={data} />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-medium">Plans</h4>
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
        <table className="w-full text-sm">
          <caption className="sr-only">Plans</caption>
          <thead>
            <tr className="border-b border-border text-left text-xs text-muted-foreground">
              <th className="py-1.5 font-normal">Plan</th>
              <th className="py-1.5 font-normal">Price</th>
              <th className="py-1.5 text-right font-normal">Members</th>
              <th className="py-1.5 text-right font-normal">Repositories</th>
              <th className="py-1.5 text-right font-normal">AI tokens a day</th>
              <th className="py-1.5" />
            </tr>
          </thead>
          <tbody>
            {data.plans.map((p) => {
              const current = p.name === data.plan;
              const paid = p.name !== "free";
              let action: React.ReactNode = null;
              if (current) action = <Badge>Current</Badge>;
              else if (paid && data.can_manage && p.available) {
                const plan = p.name as Exclude<PlanName, "free">;
                const label = !subscribed ? "Upgrade" : RANK[p.name] > RANK[data.plan] ? "Upgrade" : "Switch";
                action = (
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={busy || data.status === "past_due" || (!subscribed && !data.checkout)}
                    onClick={() => (subscribed ? change.mutate(plan) : upgrade.mutate(plan))}
                  >
                    {label}
                  </Button>
                );
              }
              return (
                <tr key={p.name} className="border-b border-border last:border-0">
                  <td className="py-2 font-medium">{PLAN_LABEL[p.name]}</td>
                  <td className="py-2 text-muted-foreground">{p.price_label}</td>
                  <td className="py-2 text-right">{number.format(p.limits.members)}</td>
                  <td className="py-2 text-right">{number.format(p.limits.repos)}</td>
                  <td className="py-2 text-right">{number.format(p.limits.daily_tokens)}</td>
                  <td className="py-2 text-right">{action}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {subscribed && data.can_manage && (
          <p className="text-xs text-muted-foreground">
            Switching plans is charged or credited right away for the rest of the period. To cancel, use Manage billing:
            the plan stays until the end of the paid period.
          </p>
        )}
        {!data.can_manage && <p className="text-xs text-muted-foreground">Only admins and owners can change the plan.</p>}
        {notice && (
          <p role="status" className="text-xs text-success">
            {notice}
          </p>
        )}
        {failure && <ErrorState>{errorText(failure, "That didn’t work. Nothing was charged; try again.")}</ErrorState>}
      </div>
    </Card>
  );
}
