"use client";

import { useState } from "react";

import { Card, CardHeader } from "@/components/ui/card";
import { Segmented } from "@/components/ui/segmented";
import type { AiUsageDetail, Analytics } from "@/lib/api";
import { errorLabel, featureLabel } from "@/lib/ai-labels";
import { formatSeconds } from "@/lib/duration";
import { ago } from "@/lib/format";
import { cn } from "@/lib/utils";

const fmt = new Intl.NumberFormat();
const VIEWS = [
  { value: "feature", label: "By purpose" },
  { value: "model", label: "By model" },
] as const;

interface UsedFor {
  key: string;
  name: React.ReactNode;
  calls: number;
  failed: number;
  last: number;
}

const CELL = "whitespace-nowrap py-2.5 pl-3 text-right";

/** Where the AI calls went: one row for each purpose or model, the longest bar for the most calls. */
export function AiSpending({ usage }: { usage: AiUsageDetail }) {
  const [view, setView] = useState<(typeof VIEWS)[number]["value"]>("feature");
  const byFeature = view === "feature";
  const rows: UsedFor[] = byFeature
    ? usage.by_feature.map((f) => ({ key: f.feature, name: featureLabel(f.feature), calls: f.provider_calls, failed: f.errors, last: f.input_tokens + f.output_tokens }))
    : usage.by_model.map((m) => ({ key: m.model, name: <code className="text-[0.8125rem]">{m.model}</code>, calls: m.provider_calls, failed: m.errors, last: m.calls_last_24h }));
  rows.sort((a, b) => b.calls - a.calls);
  const longest = Math.max(1, ...rows.map((r) => r.calls));

  return (
    <Card>
      <CardHeader
        title="Where the AI calls went"
        description={`${fmt.format(usage.provider_calls)} calls for ${fmt.format(usage.operations)} requests. A repeated try is a call too.`}
        className="flex-wrap px-5"
        action={<Segmented label="Group the calls" options={VIEWS} value={view} onChange={setView} />}
      />
      {rows.length === 0 ? (
        <p className="border-t border-border px-5 py-6 text-sm text-muted-foreground">No AI calls in the last {usage.days} days.</p>
      ) : (
        <div className="overflow-x-auto px-5 pb-2">
          <table className="w-full text-sm" key={view}>
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b border-border">
                <th scope="col" className="py-2 text-left">{byFeature ? "Purpose" : "Model"}</th>
                <th scope="col" className={cn(CELL, "py-2")}>Calls</th>
                <th scope="col" className={cn(CELL, "py-2")}>Failed</th>
                <th scope="col" className={cn(CELL, "py-2")}>{byFeature ? "Tokens" : "Last 24 h"}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.key} className="border-b border-border last:border-0">
                  <th scope="row" className="w-full min-w-28 py-2.5 text-left font-normal">
                    {r.name}
                    <span aria-hidden className="mt-1.5 block h-1 rounded-full bg-foreground/8">
                      <span
                        className="grow-across block h-full rounded-full bg-primary"
                        style={{ width: `${(r.calls / longest) * 100}%`, "--i": i } as React.CSSProperties}
                      />
                    </span>
                  </th>
                  <td className={CELL}>{fmt.format(r.calls)}</td>
                  <td className={cn(CELL, r.failed > 0 ? "font-medium text-danger" : "text-muted-foreground")}>{fmt.format(r.failed)}</td>
                  <td className={cn(CELL, "text-muted-foreground")}>{fmt.format(r.last)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The last 24 hours against the limit, how fast answers come, and what went wrong. */
export function AiAllowance({ usage, activity, now }: { usage: AiUsageDetail; activity: Analytics; now: number }) {
  const used = usage.calls_last_24h;
  const limit = usage.daily_limit;
  const share = limit ? Math.min(1, used / limit) : 0;
  const usedUp = usage.quota_hit_at !== null && now - new Date(usage.quota_hit_at).getTime() < DAY_MS;

  return (
    <Card>
      <section aria-label="AI calls in the last 24 hours" className="px-5 pb-5 pt-4">
        <h2 className="text-[0.8125rem] font-medium text-muted-foreground">AI calls, last 24 hours</h2>
        <p className="figure mt-2 text-[2.25rem] font-light leading-none tracking-[-0.02em]">
          {fmt.format(used)}
          {limit !== null && <span className="ml-2 text-sm font-normal tracking-normal text-muted-foreground">of {fmt.format(limit)}</span>}
        </p>
        {limit !== null && (
          <div
            role="progressbar"
            aria-label="AI calls in the last 24 hours against the daily limit"
            aria-valuemin={0}
            aria-valuemax={limit}
            aria-valuenow={Math.min(used, limit)}
            className="mt-3 h-1.5 overflow-hidden rounded-full bg-foreground/8"
          >
            <div className={cn("grow-across h-full rounded-full", share >= 1 ? "bg-danger" : share >= 0.8 ? "bg-warning" : "bg-primary")} style={{ width: `${share * 100}%` }} />
          </div>
        )}
        {limit !== null && share >= 0.8 && (
          <p className={cn("mt-2 text-xs font-medium", share >= 1 ? "text-danger" : "text-warning")}>{share >= 1 ? "The daily limit is reached." : "Close to the daily limit."}</p>
        )}
        {usedUp && (
          <p role="alert" className="mt-3 border-l-2 border-danger pl-3 text-sm">
            <span className="font-medium text-danger">The provider’s daily quota is used up</span> (seen {ago(usage.quota_hit_at)}). It refuses more until its day starts again. To go
            on now, turn on billing with the provider or add another provider’s key under Integrations.
          </p>
        )}
      </section>

      <dl className="figure border-t border-border px-5 py-1 text-sm">
        {activity.avg_review_seconds !== null && <Line name="Average review">{formatSeconds(activity.avg_review_seconds)}</Line>}
        {activity.avg_ci_analysis_seconds !== null && <Line name="Average CI analysis">{formatSeconds(activity.avg_ci_analysis_seconds)}</Line>}
        <Line name="Average AI answer">{usage.avg_latency_ms === null ? "–" : `${(usage.avg_latency_ms / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })} s`}</Line>
        <Line name="Failed requests">
          {fmt.format(usage.errors)} of {fmt.format(usage.operations)}
        </Line>
      </dl>

      {usage.errors_by_code.length > 0 && (
        <section aria-label="What went wrong" className="border-t border-border px-5 py-4">
          <h2 className="text-[0.8125rem] font-medium text-muted-foreground">What went wrong</h2>
          <ul className="figure mt-1.5 space-y-1.5 text-sm">
            {usage.errors_by_code.map((e) => (
              <li key={e.code} className="flex justify-between gap-3">
                <span>{errorLabel(e.code)}</span>
                <span className="font-medium">{fmt.format(e.count)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Card>
  );
}

function Line({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2">
      <dt className="text-muted-foreground">{name}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}
