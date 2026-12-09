import type { IssuePlan } from "@/lib/api";

/**
 * The plan as Markdown, for pasting into an issue comment or a task by hand. DevPilot never posts
 * it anywhere itself. Citations become `path:start-end` so they still make sense outside the app.
 */
export function planMarkdown(plan: IssuePlan): string {
  const where = new Map(plan.citations.map((c) => [c.n, `${c.path}:${c.start_line}-${c.end_line}`]));
  const cite = (text: string) => text.replace(/\[(\d{1,3})\]/g, (m, n) => (where.has(Number(n)) ? `(${where.get(Number(n))})` : m));
  const lines = [`## Plan for ${plan.repository}#${plan.number}: ${plan.title}`, "", cite(plan.summary), ""];
  if (plan.steps.length) {
    lines.push("### Steps", "");
    plan.steps.forEach((s, i) => lines.push(`${i + 1}. **${cite(s.title)}**`, `   ${cite(s.detail).replace(/\n/g, "\n   ")}`));
    lines.push("");
  }
  if (plan.risks.length) lines.push("### Risks", "", ...plan.risks.map((r) => `- ${cite(r)}`), "");
  if (plan.open_questions.length) lines.push("### Open questions", "", ...plan.open_questions.map((q) => `- ${cite(q)}`), "");
  lines.push(`_Drafted by ${plan.model} from the indexed code (confidence: ${plan.confidence}). Check it before relying on it._`);
  return lines.join("\n");
}
