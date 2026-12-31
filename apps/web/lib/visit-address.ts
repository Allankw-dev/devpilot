import { pagePattern } from "@/lib/page-pattern";

/**
 * The address a visit is counted under. Ours can hold an invitation's secret (after the `#`), a sign-in code, a question typed in a search or
 * the id of a repository, so only the site and the kind of page are kept. Null, when it can't be read, means: don't send this one.
 */
export function visitAddress(url: string): string | null {
  try {
    const { origin, pathname } = new URL(url);
    return origin + pagePattern(pathname);
  } catch {
    return null;
  }
}

/** Vercel's `beforeSend`: the report with its address reduced, or nothing. */
export function withoutDetails<Report extends { url: string }>(report: Report): Report | null {
  const url = visitAddress(report.url);
  return url === null ? null : { ...report, url };
}
