"use client";

import { useState } from "react";

import { AnswerText } from "@/components/answer-text";
import { Button } from "@/components/ui/button";
import type { IssuePlan, Repo } from "@/lib/api";
import { lineLink } from "@/lib/github-links";
import { planMarkdown } from "@/lib/issue-plan";
import { cn } from "@/lib/utils";

const CONFIDENCE_STYLE = { high: "text-success", medium: "text-muted-foreground", low: "text-danger" } as const;

/** A read-only plan for one issue: summary, steps, risks and open questions, citing the code. */
export function IssuePlanView({ plan, repo, onClose }: { plan: IssuePlan; repo: Repo; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const linkOf = (c: IssuePlan["citations"][number]) => lineLink(repo, c.path, c.start_line, c.end_line, c.commit_sha);
  const linkFor = (n: number) => {
    const c = plan.citations.find((x) => x.n === n);
    return c ? linkOf(c) : null;
  };

  return (
    <article className="rounded-lg border border-border bg-card" aria-label={`Plan for issue #${plan.number}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2 text-xs text-muted-foreground">
        <span>
          Confidence:{" "}
          <span className={cn("font-medium", CONFIDENCE_STYLE[plan.confidence])}>{plan.confidence}</span>
        </span>
        <span>
          Based on {plan.sources_considered} pieces of code and docs · {plan.model}
        </span>
      </div>

      <div className="space-y-4 px-4 py-3">
        <AnswerText text={plan.summary} linkFor={linkFor} />

        {plan.steps.length > 0 && (
          <section>
            <h3 className="text-xs font-medium text-muted-foreground">Steps</h3>
            <ol className="mt-2 space-y-3">
              {plan.steps.map((s, i) => (
                <li key={i} className="flex gap-3">
                  <span className="font-mono text-xs leading-6 text-muted-foreground">{i + 1}.</span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{s.title}</p>
                    <AnswerText text={s.detail} linkFor={linkFor} />
                  </div>
                </li>
              ))}
            </ol>
          </section>
        )}

        {plan.risks.length > 0 && <TextList title="Risks" items={plan.risks} linkFor={linkFor} />}
        {plan.open_questions.length > 0 && (
          <TextList title="Open questions" items={plan.open_questions} linkFor={linkFor} />
        )}

        {plan.withheld_lines > 0 && (
          <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
            {plan.withheld_lines} {plan.withheld_lines === 1 ? "line" : "lines"} of the issue looked like a credential and
            {plan.withheld_lines === 1 ? " was" : " were"} not sent to the AI.
          </p>
        )}
      </div>

      {plan.citations.length > 0 && (
        <div className="border-t border-border px-4 py-3">
          <h3 className="text-xs font-medium text-muted-foreground">Sources</h3>
          <ul className="mt-2 space-y-1 text-sm">
            {plan.citations.map((c) => {
              const href = linkOf(c);
              const label = `${c.path}:${c.start_line}-${c.end_line}`;
              return (
                <li key={c.n}>
                  <span className="font-mono text-xs text-primary">[{c.n}]</span>{" "}
                  {href ? (
                    <a href={href} target="_blank" rel="noopener noreferrer" className="font-mono text-[0.8rem] font-medium hover:underline">
                      {label}
                    </a>
                  ) : (
                    <span className="font-mono text-[0.8rem] font-medium">{label}</span>
                  )}
                  {c.symbol && <span className="ml-2 font-mono text-xs text-muted-foreground">{c.symbol}</span>}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2">
        <p className="text-xs text-muted-foreground">
          AI can be wrong. Nothing was posted to GitHub; check the cited code before acting on this.
        </p>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="ghost"
            onClick={async () => {
              await navigator.clipboard.writeText(planMarkdown(plan));
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
          >
            {copied ? "Copied" : "Copy as Markdown"}
          </Button>
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </article>
  );
}

function TextList({ title, items, linkFor }: { title: string; items: string[]; linkFor: (n: number) => string | null }) {
  return (
    <section>
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        {items.map((item, i) => (
          <li key={i}>
            <AnswerText text={item} linkFor={linkFor} />
          </li>
        ))}
      </ul>
    </section>
  );
}
