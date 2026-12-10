import type { DocDraft } from "@/lib/api";
import { CODE_LANGUAGES } from "@/lib/test-draft";

/** Whether to offer "Draft docs" for a file. The API checks again; this only hides a button. */
export function canDraftDocs(language: string | null): boolean {
  return language !== null && CODE_LANGUAGES.has(language);
}

/** The draft as Markdown, for pasting into a pull request, a wiki or a README by hand. */
export function docsMarkdown(draft: DocDraft): string {
  const where = new Map(draft.citations.map((c) => [c.n, `${c.path}:${c.start_line}-${c.end_line}`]));
  const cite = (text: string) =>
    text.replace(/\[(\d{1,3})\]/g, (m, n) => (where.has(Number(n)) ? `(${where.get(Number(n))})` : m));
  const lines = [`## ${draft.path}`, "", cite(draft.overview), ""];
  for (const e of draft.entries) {
    const at = e.line ? ` (line ${e.line})` : "";
    const fence = e.comment.includes("```") ? "````" : "```";
    lines.push(`### \`${e.name}\`${at}`, "", cite(e.summary), "", fence, e.comment, fence, "");
  }
  lines.push(`_Drafted by ${draft.model} (confidence: ${draft.confidence}). Check it against the code before using it._`);
  return lines.join("\n");
}
