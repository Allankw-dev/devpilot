"use client";

import { RotateCw, TriangleAlert } from "lucide-react";

import { CitedText } from "@/components/assistant/cited-text";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CopyButton } from "@/components/ui/copy-button";
import { Skeleton } from "@/components/ui/skeleton";
import type { AssistantMessage, Repo } from "@/lib/api";
import { cn } from "@/lib/utils";

/** A question, as written. */
export function UserMessage({ text }: { text: string }) {
  return <h2 className="mb-3 max-w-[60ch] whitespace-pre-wrap text-lg font-medium leading-7 tracking-[-0.005em] wrap-anywhere">{text}</h2>;
}

const LINES = ["w-11/12", "w-4/5", "w-full", "w-3/5"];

/** An answer on its way, in the shape it will have. */
export function AnswerLoading({ children }: { children: string }) {
  return (
    <Card role="status" className="arrive @container p-5 sm:p-6">
      <p className="mb-5 text-sm text-muted-foreground">{children}</p>
      <div className="grid gap-6 @[38rem]:grid-cols-[minmax(0,1fr)_14.5rem] @[38rem]:gap-x-6 @3xl:gap-x-10">
        <div className="space-y-3.5">
          {LINES.map((width, i) => (
            <Skeleton key={i} className={cn("h-3.5", width)} />
          ))}
        </div>
        <div className="space-y-3.5">
          <Skeleton className="h-3 w-4/5" />
          <Skeleton className="h-3 w-3/5" />
        </div>
      </div>
    </Card>
  );
}

/** One answer: the text with its checked sources beside it, what it doesn't cover, and how sure the model was. */
export function AssistantAnswer({
  message,
  repos,
  canRegenerate,
  regenerating,
  onRegenerate,
}: {
  message: AssistantMessage;
  repos: Map<string, Repo>;
  canRegenerate: boolean;
  regenerating: boolean;
  onRegenerate: () => void;
}) {
  if (regenerating) return <AnswerLoading>Generating this answer again…</AnswerLoading>;
  const basis = [message.sources_considered !== null && `Based on ${message.sources_considered} pieces of code and docs`, message.model].filter(Boolean);
  return (
    <Card role="article" aria-label="Answer">
      <div className="p-5 sm:p-6">
        <CitedText text={message.content} citations={message.citations} repos={repos} />
      </div>
      {message.missing_context && (
        <p className="flex gap-3 border-t border-border bg-warning/10 px-5 py-3 text-sm leading-relaxed sm:px-6">
          <TriangleAlert aria-hidden className="mt-1 h-4 w-4 shrink-0 text-warning" />
          <span>
            <span className="font-medium">Not covered by the code found:</span> {message.missing_context}
          </span>
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2.5 border-t border-border bg-foreground/[0.025] px-5 py-2.5 sm:px-6">
        <div className="min-w-0 flex-1 basis-72 text-xs leading-relaxed text-muted-foreground">
          <p>
            {/* The model's own guess, so never green. What is checked is that the sources exist. */}
            Confidence:{" "}
            <span className={cn("font-medium", message.confidence === "low" ? "text-warning" : "text-foreground")}>{message.confidence ?? "unknown"}</span>
            {basis.length > 0 && <span> · {basis.join(" · ")}</span>}
          </p>
          <p>AI can be wrong. Check the cited code before relying on this.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <CopyButton text={() => message.content}>Copy answer</CopyButton>
          {canRegenerate && (
            <Button size="sm" onClick={onRegenerate}>
              <RotateCw aria-hidden className="h-3.5 w-3.5" /> Generate again
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}
