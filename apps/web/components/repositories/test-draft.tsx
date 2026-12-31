"use client";

import { AnswerText } from "@/components/answer-text";
import { FilePath } from "@/components/file-path";
import { citationLinks, CodeBox, DraftFrame, DraftSection, heldBack, HIDDEN, Names, NOT_SENT, TextList } from "@/components/repositories/draft-parts";
import { CopyButton } from "@/components/ui/copy-button";
import type { Repo, TestDraft } from "@/lib/api";
import { draftMarkdown } from "@/lib/test-draft";

const SYNTAX: Record<TestDraft["syntax"], string> = {
  ok: "Parses as Python (not run)",
  error: "Doesn’t parse",
  not_checked: "Syntax not checked for this language",
};

/**
 * A test file drafted for one source file. Everything is shown as text: DevPilot never runs it,
 * stores it or sends it anywhere. What the server checked (citations, names, location, syntax,
 * risky calls) is shown next to the code so the reader knows what to look at.
 */
export function TestDraftView({ draft, repo, onClose }: { draft: TestDraft; repo: Repo; onClose: () => void }) {
  const linkFor = citationLinks(repo, draft.citations);
  const missing = draft.targets.filter((t) => !t.found);
  const lines = draft.code.split("\n").length;

  const check: React.ReactNode[] = [...draft.warnings];
  if (draft.syntax === "error") check.push(`The code doesn’t parse (${draft.syntax_error}).`);
  if (missing.length > 0)
    check.push(
      <>
        Named as tested but not found in {draft.path}: <Names names={missing.map((t) => t.name)} />
      </>,
    );

  const notes: string[] = [];
  if (draft.source_withheld_lines > 0) notes.push(heldBack(draft.source_withheld_lines, "file", NOT_SENT));
  if (draft.source_truncated) notes.push("The file is long: only its start was sent, so later code has no tests here.");
  if (draft.withheld_code_lines > 0) notes.push(heldBack(draft.withheld_code_lines, "draft", HIDDEN));
  if (draft.code_truncated) notes.push("The draft was too long and is cut short.");

  return (
    <DraftFrame
      label={`Draft tests for ${draft.path}`}
      confidence={draft.confidence}
      basis={`${draft.framework} · based on ${draft.sources_considered} pieces of code · ${draft.model}`}
      check={{ title: "Check before running", items: check }}
      notes={notes}
      repo={repo}
      citations={draft.citations}
      caution="AI can be wrong. Nothing was run, saved or sent to GitHub; read the code before you run it."
      markdown={() => draftMarkdown(draft)}
      onClose={onClose}
    >
      <div>
        <p className="text-sm">
          {draft.test_path ? (
            <>
              Suggested file <FilePath path={draft.test_path} />
            </>
          ) : (
            "No location suggested"
          )}
        </p>
        <p className="mb-3 mt-0.5 text-xs text-muted-foreground">
          {SYNTAX[draft.syntax]}
          {draft.test_path_note && ` · ${draft.test_path_note}`}
        </p>
        <CodeBox tall head={`${lines} ${lines === 1 ? "line" : "lines"}`} copy={<CopyButton text={() => draft.code}>Copy code</CopyButton>}>
          {draft.code}
        </CodeBox>
      </div>

      {draft.cases.length > 0 && (
        <DraftSection title="What each test checks">
          <ul className="space-y-3">
            {draft.cases.map((c, i) => (
              <li key={i} className="max-w-[72ch]">
                <code className="font-mono text-[0.8125rem] font-medium wrap-anywhere">{c.name}</code>
                <AnswerText text={c.checks} linkFor={linkFor} />
              </li>
            ))}
          </ul>
        </DraftSection>
      )}

      <TextList title="Assumptions" items={draft.assumptions} linkFor={linkFor} />
    </DraftFrame>
  );
}
