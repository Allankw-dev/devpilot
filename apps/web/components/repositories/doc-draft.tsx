"use client";

import { AnswerText } from "@/components/answer-text";
import { citationLinks, CodeBox, DraftFrame, DraftSection, heldBack, HIDDEN, Names, NOT_SENT } from "@/components/repositories/draft-parts";
import { CopyButton } from "@/components/ui/copy-button";
import type { DocDraft, Repo } from "@/lib/api";
import { docsMarkdown } from "@/lib/doc-draft";

/**
 * Documentation drafted for one file: an overview and a doc comment per name. Everything is shown
 * as text and nothing is saved. Line numbers are where the server found each name in the file, and
 * link to that line in the viewer below.
 */
export function DocDraftView({ draft, repo, onClose }: { draft: DocDraft; repo: Repo; onClose: () => void }) {
  const linkFor = citationLinks(repo, draft.citations);
  const missing = draft.entries.filter((e) => e.line === null);
  const unsafe = draft.entries.filter((e) => !e.comment_ok).length;

  const check: React.ReactNode[] = [];
  if (missing.length > 0)
    check.push(
      <>
        Not found in {draft.path}: <Names names={missing.map((e) => e.name)} />
      </>,
    );
  if (unsafe > 0)
    check.push(
      unsafe === 1
        ? "One comment isn’t only a comment; read it before pasting."
        : `${unsafe} comments aren’t only comments; read them before pasting.`,
    );

  const notes: string[] = [];
  if (draft.source_withheld_lines > 0) notes.push(heldBack(draft.source_withheld_lines, "file", NOT_SENT));
  if (draft.source_truncated) notes.push("The file is long: only its start was sent, so later code isn’t documented here.");
  if (draft.withheld_comment_lines > 0) notes.push(heldBack(draft.withheld_comment_lines, "draft", HIDDEN));

  return (
    <DraftFrame
      label={`Draft docs for ${draft.path}`}
      confidence={draft.confidence}
      basis={`${draft.entries.length} ${draft.entries.length === 1 ? "name" : "names"} · based on ${draft.sources_considered} pieces of code · ${draft.model}`}
      check={{ title: "Check before using", items: check }}
      notes={notes}
      repo={repo}
      citations={draft.citations}
      caution="AI can be wrong. Nothing was saved or sent to GitHub; check each comment against the code."
      markdown={() => docsMarkdown(draft)}
      onClose={onClose}
    >
      <DraftSection title="Overview">
        <AnswerText text={draft.overview} linkFor={linkFor} className="max-w-[72ch]" />
      </DraftSection>

      {draft.entries.length > 0 ? (
        <ol className="space-y-6">
          {draft.entries.map((e, i) => (
            <li key={`${e.name}-${i}`}>
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <code className="font-mono text-[0.8125rem] font-semibold wrap-anywhere">{e.name}</code>
                <span className="text-xs text-muted-foreground">{e.kind}</span>
                <span className="ml-auto font-mono text-xs text-muted-foreground">
                  {e.line ? (
                    <a href={`#L${e.line}`} className="rounded-sm text-primary hover:underline">
                      line {e.line}
                    </a>
                  ) : (
                    "not in the file"
                  )}
                </span>
              </div>
              <AnswerText text={e.summary} linkFor={linkFor} className="mb-2.5 mt-1 max-w-[72ch]" />
              <CodeBox
                warn={!e.comment_ok}
                head={e.comment_ok ? "Doc comment" : `Check this: ${e.comment_note ?? "not only a comment"}`}
                copy={
                  <CopyButton label={`Copy the comment for ${e.name}`} text={() => e.comment}>
                    Copy
                  </CopyButton>
                }
              >
                {e.comment}
              </CodeBox>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-muted-foreground">Nothing in this file needed a doc comment, according to the draft.</p>
      )}
    </DraftFrame>
  );
}
