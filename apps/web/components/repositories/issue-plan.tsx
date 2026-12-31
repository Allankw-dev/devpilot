"use client";

import { AnswerText } from "@/components/answer-text";
import { citationLinks, DraftFrame, DraftSection, heldBack, NOT_SENT, TextList } from "@/components/repositories/draft-parts";
import type { IssuePlan, Repo } from "@/lib/api";
import { planMarkdown } from "@/lib/issue-plan";

/** A read-only plan for one issue: summary, steps, risks and open questions, citing the code. */
export function IssuePlanView({ plan, repo, onClose }: { plan: IssuePlan; repo: Repo; onClose: () => void }) {
  const linkFor = citationLinks(repo, plan.citations);
  return (
    <DraftFrame
      label={`Plan for issue #${plan.number}`}
      confidence={plan.confidence}
      basis={`Based on ${plan.sources_considered} pieces of code and docs · ${plan.model}`}
      notes={plan.withheld_lines > 0 ? [heldBack(plan.withheld_lines, "issue", NOT_SENT)] : []}
      repo={repo}
      citations={plan.citations}
      caution="AI can be wrong. Nothing was posted to GitHub; check the cited code before acting on this."
      markdown={() => planMarkdown(plan)}
      onClose={onClose}
    >
      <AnswerText text={plan.summary} linkFor={linkFor} className="max-w-[72ch] text-[0.9375rem]" />

      {plan.steps.length > 0 && (
        <DraftSection title="Steps">
          <ol>
            {plan.steps.map((s, i) => (
              <li key={i} className="group/step flex gap-3.5">
                <span aria-hidden className="flex flex-col items-center">
                  <span className="figure flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border-strong text-xs">{i + 1}</span>
                  <span className="my-1 w-px flex-1 bg-border-strong group-last/step:hidden" />
                </span>
                <div className="min-w-0 max-w-[72ch] flex-1 pb-4 group-last/step:pb-0">
                  <p className="text-sm font-medium leading-6">{s.title}</p>
                  <AnswerText text={s.detail} linkFor={linkFor} className="mt-0.5" />
                </div>
              </li>
            ))}
          </ol>
        </DraftSection>
      )}

      <TextList title="Risks" items={plan.risks} linkFor={linkFor} />
      <TextList title="Open questions" items={plan.open_questions} linkFor={linkFor} />
    </DraftFrame>
  );
}
