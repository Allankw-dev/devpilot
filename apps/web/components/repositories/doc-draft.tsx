"use client";

import { useState } from "react";

import { AnswerText } from "@/components/answer-text";
import { Button } from "@/components/ui/button";
import type { DocDraft, Repo } from "@/lib/api";
import { docsMarkdown } from "@/lib/doc-draft";
import { lineLink } from "@/lib/github-links";
import { cn } from "@/lib/utils";

const CONFIDENCE_STYLE = { high: "text-success", medium: "text-muted-foreground", low: "text-danger" } as const;

/**
 * Documentation drafted for one file: an overview and a doc comment per name. Everything is shown
 * as text and nothing is saved. Line numbers are where the server found each name in the file, and
 * link to that line in the viewer below.
 */
export function DocDraftView({ draft, repo, onClose }: { draft: DocDraft; repo: Repo; onClose: () => void }) {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(key);
    setTimeout(() => setCopied(null), 2000);
  };
  const linkOf = (c: DocDraft["citations"][number]) => lineLink(repo, c.path, c.start_line, c.end_line, c.commit_sha);
  const linkFor = (n: number) => {
    const c = draft.citations.find((x) => x.n === n);
    return c ? linkOf(c) : null;
  };
  const missing = draft.entries.filter((e) => e.line === null);
  const unsafe = draft.entries.filter((e) => !e.comment_ok);
  const notes: string[] = [];
  if (draft.source_withheld_lines > 0)
    notes.push(
      `${draft.source_withheld_lines} ${draft.source_withheld_lines === 1 ? "line" : "lines"} of the file looked like a credential and ${draft.source_withheld_lines === 1 ? "was" : "were"} not sent to the AI.`,
    );
  if (draft.source_truncated) notes.push("The file is long: only its start was sent, so later code isn't documented here.");
  if (draft.withheld_comment_lines > 0)
    notes.push(
      `${draft.withheld_comment_lines} ${draft.withheld_comment_lines === 1 ? "line" : "lines"} of the draft looked like a credential and ${draft.withheld_comment_lines === 1 ? "is" : "are"} hidden.`,
    );

  return (
    <article className="min-w-0 rounded-lg border border-border bg-card" aria-label={`Draft docs for ${draft.path}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2 text-xs text-muted-foreground">
        <span>
          Confidence: <span className={cn("font-medium", CONFIDENCE_STYLE[draft.confidence])}>{draft.confidence}</span>
        </span>
        <span>
          {draft.entries.length} {draft.entries.length === 1 ? "name" : "names"} · based on {draft.sources_considered} pieces of code
          · {draft.model}
        </span>
      </div>

      {(missing.length > 0 || unsafe.length > 0) && (
        <section className="space-y-1 border-b border-border bg-warning/10 px-4 py-2 text-sm" aria-label="Check before using">
          <h3 className="text-xs font-medium text-warning">Check before using</h3>
          <ul className="list-disc space-y-0.5 pl-5 text-xs">
            {missing.length > 0 && (
              <li>
                Not found in {draft.path}:{" "}
                {missing.map((e, i) => (
                  <span key={`${e.name}-${i}`}>
                    {i > 0 && ", "}
                    <code className="break-all font-mono">{e.name}</code>
                  </span>
                ))}
              </li>
            )}
            {unsafe.length > 0 && (
              <li>
                {unsafe.length === 1 ? "One comment isn’t" : `${unsafe.length} comments aren’t`} only a comment; read{" "}
                {unsafe.length === 1 ? "it" : "them"} before pasting.
              </li>
            )}
          </ul>
        </section>
      )}

      <div className="space-y-4 px-4 py-3">
        <section>
          <h3 className="text-xs font-medium text-muted-foreground">Overview</h3>
          <AnswerText text={draft.overview} linkFor={linkFor} />
        </section>

        {draft.entries.length > 0 ? (
          <ol className="space-y-4">
            {draft.entries.map((e, i) => (
              <li key={`${e.name}-${i}`} className="space-y-1.5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <p className="min-w-0 text-sm">
                    <code className="break-all font-mono text-[0.8rem] font-medium">{e.name}</code>
                    <span className="ml-2 text-xs text-muted-foreground">{e.kind}</span>
                  </p>
                  <span className="text-xs text-muted-foreground">
                    {e.line ? (
                      <a href={`#L${e.line}`} className="text-primary hover:underline">
                        line {e.line}
                      </a>
                    ) : (
                      "not in the file"
                    )}
                  </span>
                </div>
                <AnswerText text={e.summary} linkFor={linkFor} />
                <div className={cn("rounded-md border", e.comment_ok ? "border-border" : "border-warning")}>
                  <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-1 text-xs text-muted-foreground">
                    <span>{e.comment_ok ? "Doc comment" : `Check this: ${e.comment_note ?? "not only a comment"}`}</span>
                    <Button size="sm" variant="ghost" onClick={() => copy(`c${i}`, e.comment)} aria-label={`Copy the comment for ${e.name}`}>
                      {copied === `c${i}` ? "Copied" : "Copy"}
                    </Button>
                  </div>
                  <pre className="max-h-64 max-w-full overflow-auto px-3 py-2 font-mono text-xs leading-5">
                    <code>{e.comment}</code>
                  </pre>
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing in this file needed a doc comment, according to the draft.</p>
        )}

        {notes.length > 0 && (
          <ul className="space-y-1 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
            {notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        )}
      </div>

      {draft.citations.length > 0 && (
        <div className="border-t border-border px-4 py-3">
          <h3 className="text-xs font-medium text-muted-foreground">Sources</h3>
          <ul className="mt-2 space-y-1 text-sm">
            {draft.citations.map((c) => {
              const href = linkOf(c);
              const label = `${c.path}:${c.start_line}-${c.end_line}`;
              return (
                <li key={c.n} className="break-all">
                  <span className="font-mono text-xs text-primary">[{c.n}]</span>{" "}
                  {href ? (
                    <a href={href} target="_blank" rel="noopener noreferrer" className="font-mono text-[0.8rem] font-medium hover:underline">
                      {label}
                    </a>
                  ) : (
                    <span className="font-mono text-[0.8rem] font-medium">{label}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2">
        <p className="text-xs text-muted-foreground">AI can be wrong. Nothing was saved or sent to GitHub; check each comment against the code.</p>
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" onClick={() => copy("md", docsMarkdown(draft))}>
            {copied === "md" ? "Copied" : "Copy as Markdown"}
          </Button>
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </article>
  );
}
