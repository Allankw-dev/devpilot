import type { Finding, Severity } from "@/lib/api";

const ORDER: Severity[] = ["critical", "high", "medium", "low", "info"];

/** Where a finding stands on the review page, and its note in the diff. */
export const findingAnchor = (id: string) => `finding-${id}`;
export const diffAnchor = (id: string) => `diff-${id}`;

export const openFindings = (findings: Finding[]): Finding[] => findings.filter((f) => f.status === "open");

/** The most serious first; equals keep the review's own order. */
export function bySeverity(findings: Finding[]): Finding[] {
  return [...findings].sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity));
}

/** "app/auth.py:11-12", or only the path when the finding is about the whole file. */
export function findingPlace({ file, start_line: start, end_line: end }: Pick<Finding, "file" | "start_line" | "end_line">): string {
  if (start <= 0) return file;
  return end > start ? `${file}:${start}-${end}` : `${file}:${start}`;
}
