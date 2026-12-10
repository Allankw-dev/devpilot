import type { TestDraft } from "@/lib/api";

/** Languages the API drafts tests and docs for (apps/api/app/api/file_flow.py, CODE_LANGUAGES). */
export const CODE_LANGUAGES = new Set([
  "c", "cpp", "csharp", "dart", "go", "groovy", "java", "javascript", "kotlin", "lua",
  "php", "python", "r", "ruby", "rust", "scala", "shell", "svelte", "swift", "typescript", "vue",
]);

/** Paths that already hold tests (apps/api/app/services/source_context.py, _TEST_PATH). */
const TEST_PATH =
  /(^|\/)(tests?|__tests__|spec|specs)\/|(^|\/)test_[^/]+\.py$|_test\.(py|go)$|\.(test|spec)\.[cm]?[jt]sx?$|Tests?\.(java|kt|cs)$/i;

export function isTestPath(path: string): boolean {
  return TEST_PATH.test(path);
}

/** Whether to offer "Draft tests" for a file. The API checks again; this only hides a button. */
export function canDraftTests(path: string, language: string | null): boolean {
  return language !== null && CODE_LANGUAGES.has(language) && !isTestPath(path);
}

/** The draft as Markdown, for pasting into a pull request or a task by hand. */
export function draftMarkdown(draft: TestDraft): string {
  const where = new Map(draft.citations.map((c) => [c.n, `${c.path}:${c.start_line}-${c.end_line}`]));
  const cite = (text: string) =>
    text.replace(/\[(\d{1,3})\]/g, (m, n) => (where.has(Number(n)) ? `(${where.get(Number(n))})` : m));
  const fence = draft.code.includes("```") ? "````" : "```";
  const lines = [`## Draft tests for ${draft.repository} ${draft.path}`, ""];
  if (draft.test_path) lines.push(`Suggested file: \`${draft.test_path}\` (${draft.framework})`, "");
  if (draft.cases.length) lines.push("### Cases", "", ...draft.cases.map((c) => `- \`${c.name}\`: ${cite(c.checks)}`), "");
  if (draft.assumptions.length) lines.push("### Assumptions", "", ...draft.assumptions.map((a) => `- ${cite(a)}`), "");
  lines.push(fence, draft.code, fence, "");
  lines.push(`_Drafted by ${draft.model} (confidence: ${draft.confidence}). Not run. Read it before running it._`);
  return lines.join("\n");
}
