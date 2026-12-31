import type { GraphFile, GraphLinkKind, IndexStatus, Repo } from "@/lib/api";

/** The repository page showing the graph, optionally focused on one file. Both are bookmarkable. */
export function dependenciesHref(repoId: string, file?: string): string {
  const base = `/repositories/${repoId}?tab=dependencies`;
  return file ? `${base}&file=${encodeURIComponent(file)}` : base;
}

const MAPPED_LANGUAGES = new Set(["python", "javascript", "typescript"]);

/** Whether a file of this language is on the repository's dependency map. */
export function isMapped(repo: Pick<Repo, "index">, language: string | null): boolean {
  return repo.index.mapped_at !== null && language !== null && MAPPED_LANGUAGES.has(language);
}

/** The line on GitHub, at the commit that was indexed (not the branch, which may have moved on). */
export function sourceLink(
  repo: Pick<Repo, "html_url">,
  commitSha: string | null,
  path: string,
  line: number,
): string | null {
  if (!commitSha) return null;
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  return `${repo.html_url}/blob/${commitSha}/${encoded}#L${line}`;
}

/** What to say instead of the graph while there is nothing (yet) to show. Null = show the graph. */
export function indexNote(status: IndexStatus, analyzedFiles: number): string | null {
  switch (status) {
    case "none":
      return "This repository has not been indexed yet. Index it from the Overview tab to see how its files depend on each other.";
    case "queued":
    case "running":
      return "Indexing is in progress. The graph appears once the imports of every file have been read.";
    case "failed":
    case "cancelled":
      return analyzedFiles === 0
        ? "The last index stopped before the graph was built. Start it again from the Overview tab."
        : null;
    default:
      return analyzedFiles === 0
        ? "No Python, JavaScript or TypeScript files were found in the index, so there is no graph to show."
        : null;
  }
}

export const KIND_LABEL: Record<GraphLinkKind, { text: string; tone: "neutral" | "warning" }> = {
  internal: { text: "in this repository", tone: "neutral" },
  external: { text: "package", tone: "neutral" },
  unresolved: { text: "file not found", tone: "warning" },
};

/** One sentence on how far a change could reach, from the import statements only. */
export function impactSentence(impact: GraphFile["impact"]): string {
  if (impact.total === 0) return "No other indexed file imports this one.";
  const files = (n: number) => (n === 1 ? "1 file" : `${n} files`);
  const imports = impact.direct === 1 ? "imports" : "import";
  const indirect = impact.total - impact.direct;
  return indirect === 0
    ? `${files(impact.direct)} ${imports} this one directly.`
    : `${files(impact.direct)} ${imports} this one directly, and ${files(indirect)} more through other files.`;
}

/** The text of a file-lookup box as an exact repository path (a leading ./ or / is not part of one). */
export function cleanPath(input: string): string {
  return input.trim().replace(/^(\.\/|\/)+/, "");
}
