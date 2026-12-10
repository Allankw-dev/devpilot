"use client";

import { useState } from "react";

import { AnswerText } from "@/components/answer-text";
import { Button } from "@/components/ui/button";
import type { Repo, TestDraft } from "@/lib/api";
import { lineLink } from "@/lib/github-links";
import { draftMarkdown } from "@/lib/test-draft";
import { cn } from "@/lib/utils";

const CONFIDENCE_STYLE = { high: "text-success", medium: "text-muted-foreground", low: "text-danger" } as const;
const SYNTAX: Record<TestDraft["syntax"], string> = {
  ok: "Parses as Python (not run)",
  error: "Doesn’t parse",
  not_checked: "Syntax not checked for this language",
};

function useCopy(): [string | null, (key: string, text: string) => Promise<void>] {
  const [copied, setCopied] = useState<string | null>(null);
  return [
    copied,
    async (key, text) => {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(null), 2000);
    },
  ];
}

/**
 * A test file drafted for one source file. Everything is shown as text: DevPilot never runs it,
 * stores it or sends it anywhere. What the server checked (citations, names, location, syntax,
 * risky calls) is shown next to the code so the reader knows what to look at.
 */
export function TestDraftView({ draft, repo, onClose }: { draft: TestDraft; repo: Repo; onClose: () => void }) {
  const [copied, copy] = useCopy();
  const linkOf = (c: TestDraft["citations"][number]) => lineLink(repo, c.path, c.start_line, c.end_line, c.commit_sha);
  const linkFor = (n: number) => {
    const c = draft.citations.find((x) => x.n === n);
    return c ? linkOf(c) : null;
  };
  const missing = draft.targets.filter((t) => !t.found);
  const notes: string[] = [];
  if (draft.source_withheld_lines > 0)
    notes.push(
      `${draft.source_withheld_lines} ${draft.source_withheld_lines === 1 ? "line" : "lines"} of the file looked like a credential and ${draft.source_withheld_lines === 1 ? "was" : "were"} not sent to the AI.`,
    );
  if (draft.source_truncated) notes.push("The file is long: only its start was sent, so later code has no tests here.");
  if (draft.withheld_code_lines > 0)
    notes.push(
      `${draft.withheld_code_lines} ${draft.withheld_code_lines === 1 ? "line" : "lines"} of the draft looked like a credential and ${draft.withheld_code_lines === 1 ? "is" : "are"} hidden.`,
    );
  if (draft.code_truncated) notes.push("The draft was too long and is cut short.");

  return (
    <article className="min-w-0 rounded-lg border border-border bg-card" aria-label={`Draft tests for ${draft.path}`}>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2 text-xs text-muted-foreground">
        <span>
          Confidence: <span className={cn("font-medium", CONFIDENCE_STYLE[draft.confidence])}>{draft.confidence}</span>
        </span>
        <span>
          {draft.framework} · based on {draft.sources_considered} pieces of code · {draft.model}
        </span>
      </div>

      {(draft.warnings.length > 0 || missing.length > 0 || draft.syntax === "error") && (
        <section className="space-y-1 border-b border-border bg-warning/10 px-4 py-2 text-sm" aria-label="Check before running">
          <h3 className="text-xs font-medium text-warning">Check before running</h3>
          <ul className="list-disc space-y-0.5 pl-5 text-xs">
            {draft.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
            {draft.syntax === "error" && <li>The code doesn’t parse ({draft.syntax_error}).</li>}
            {missing.length > 0 && (
              <li>
                Named as tested but not found in {draft.path}:{" "}
                {missing.map((t, i) => (
                  <span key={t.name}>
                    {i > 0 && ", "}
                    <code className="break-all font-mono">{t.name}</code>
                  </span>
                ))}
              </li>
            )}
          </ul>
        </section>
      )}

      <div className="space-y-4 px-4 py-3">
        <div className="space-y-0.5 text-sm">
          <p className="min-w-0">
            {draft.test_path ? (
              <>
                Suggested file <code className="break-all font-mono text-[0.8rem] font-medium">{draft.test_path}</code>
              </>
            ) : (
              "No location suggested"
            )}
          </p>
          <p className="text-xs text-muted-foreground">
            {SYNTAX[draft.syntax]}
            {draft.test_path_note && ` · ${draft.test_path_note}`}
          </p>
        </div>

        <div className="rounded-md border border-border">
          <div className="flex items-center justify-between border-b border-border px-3 py-1.5 text-xs text-muted-foreground">
            <span>{draft.code.split("\n").length} lines</span>
            <Button size="sm" variant="ghost" onClick={() => copy("code", draft.code)}>
              {copied === "code" ? "Copied" : "Copy code"}
            </Button>
          </div>
          <pre className="max-h-[32rem] max-w-full overflow-auto px-3 py-2 font-mono text-xs leading-5">
            <code>{draft.code}</code>
          </pre>
        </div>

        {draft.cases.length > 0 && (
          <section>
            <h3 className="text-xs font-medium text-muted-foreground">What each test checks</h3>
            <ul className="mt-2 space-y-2">
              {draft.cases.map((c, i) => (
                <li key={i}>
                  <code className="break-all font-mono text-xs font-medium">{c.name}</code>
                  <AnswerText text={c.checks} linkFor={linkFor} />
                </li>
              ))}
            </ul>
          </section>
        )}

        {draft.assumptions.length > 0 && (
          <section>
            <h3 className="text-xs font-medium text-muted-foreground">Assumptions</h3>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {draft.assumptions.map((a, i) => (
                <li key={i}>
                  <AnswerText text={a} linkFor={linkFor} />
                </li>
              ))}
            </ul>
          </section>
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
                <li key={c.n}>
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
        <p className="text-xs text-muted-foreground">
          AI can be wrong. Nothing was run, saved or sent to GitHub; read the code before you run it.
        </p>
        <div className="flex gap-2">
          <Button size="sm" variant="ghost" onClick={() => copy("md", draftMarkdown(draft))}>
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
