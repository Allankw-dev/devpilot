import type { CommitRow } from "@/lib/api";

export interface CommitDay {
  label: string;
  commits: CommitRow[];
}

const DAY = 24 * 60 * 60 * 1000;
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** Whole days between then and now, in the reader's time zone: 0 is today. */
export function daysAgo(iso: string, now: Date): number {
  // Rounded, because a day with a clock change isn't exactly 24 hours long.
  return Math.round((startOfDay(now) - startOfDay(new Date(iso))) / DAY);
}

function dayLabel(iso: string | null, now: Date): string {
  if (!iso) return "Date unknown";
  const day = new Date(iso);
  const ago = daysAgo(iso, now);
  if (ago === 0) return "Today";
  if (ago === 1) return "Yesterday";
  const sameYear = day.getFullYear() === now.getFullYear();
  return day.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

/** Commits under the day they were made, in the reader's time zone. The order stays as it came. */
export function byDay(commits: CommitRow[], now = new Date()): CommitDay[] {
  const days: CommitDay[] = [];
  for (const commit of commits) {
    const label = dayLabel(commit.committed_at, now);
    const last = days.at(-1);
    if (last?.label === label) last.commits.push(commit);
    else days.push({ label, commits: [commit] });
  }
  return days;
}

/** "14:05", or nothing when the time isn't known. */
export function timeOf(iso: string | null): string | null {
  return iso && new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}
