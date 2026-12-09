import type { ChangedFile, Finding } from "@/lib/api";

/** Where each open finding of one file goes in its diff. */
export interface FileFindings {
  /** new-file line number -> findings whose range covers it (for the amber edge) */
  covering: Map<number, Finding[]>;
  /** new-file line number -> findings to show right after that line (the last shown line of the range) */
  after: Map<number, Finding[]>;
  /** findings about the whole file, or whose lines aren't in the diff shown */
  elsewhere: Finding[];
}

export function placeFindings(file: ChangedFile, findings: Finding[]): FileFindings {
  const shown = new Set<number>();
  for (const h of file.hunks) for (const l of h.lines) if (l.new_no !== null) shown.add(l.new_no);
  const covering = new Map<number, Finding[]>();
  const after = new Map<number, Finding[]>();
  const elsewhere: Finding[] = [];
  for (const f of findings) {
    if (f.file !== file.path || f.status !== "open") continue;
    const lines = f.start_line > 0 ? range(f.start_line, Math.max(f.end_line, f.start_line)).filter((n) => shown.has(n)) : [];
    if (lines.length === 0) {
      elsewhere.push(f);
      continue;
    }
    for (const n of lines) covering.set(n, [...(covering.get(n) ?? []), f]);
    const last = lines[lines.length - 1];
    after.set(last, [...(after.get(last) ?? []), f]);
  }
  return { covering, after, elsewhere };
}

/** Open findings about a file, for the count next to its name. */
export function openFindingsFor(path: string, findings: Finding[]): number {
  return findings.filter((f) => f.file === path && f.status === "open").length;
}

function range(from: number, to: number): number[] {
  const out: number[] = [];
  for (let n = from; n <= Math.min(to, from + 5000); n++) out.push(n);
  return out;
}
