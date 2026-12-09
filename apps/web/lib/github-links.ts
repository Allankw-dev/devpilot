import type { Repo } from "@/lib/api";

const COMMIT_ID = /^[0-9a-f]{40}([0-9a-f]{24})?$/; // SHA-1, or SHA-256 repositories

/**
 * Link to the exact lines of a file on GitHub, or null if there is nothing to link to.
 *
 * With `commit` (the commit the lines were indexed at) the link shows exactly the lines that were
 * cited, even after the branch has moved on. Without it, the default branch, where the lines may
 * have shifted since.
 */
export function lineLink(
  repo: Pick<Repo, "html_url" | "default_branch"> | undefined,
  path: string,
  startLine: number,
  endLine: number,
  commit?: string | null,
): string | null {
  if (!repo) return null;
  const ref = commit && COMMIT_ID.test(commit) ? commit : repo.default_branch;
  if (!ref) return null;
  const encodedPath = path.split("/").map(encodeURIComponent).join("/");
  return `${repo.html_url}/blob/${encodeURIComponent(ref)}/${encodedPath}#L${startLine}-L${endLine}`;
}
