import type { TreeEntry } from "@/lib/api";

/** The folders leading to a path, for the breadcrumb: "a/b/c.py" -> ["a", "a/b", "a/b/c.py"]. */
export function crumbs(path: string): { name: string; path: string }[] {
  const parts = path.split("/").filter(Boolean);
  return parts.map((name, i) => ({ name, path: parts.slice(0, i + 1).join("/") }));
}

/** The entries directly inside a folder ("" is the top), folders first, then by name. */
export function childrenOf(entries: TreeEntry[], dir: string): TreeEntry[] {
  const prefix = dir ? `${dir}/` : "";
  const out = entries.filter((e) => e.path.startsWith(prefix) && e.path.length > prefix.length && !e.path.slice(prefix.length).includes("/"));
  return out.sort((a, b) => {
    const da = a.type === "dir" ? 0 : 1;
    const db = b.type === "dir" ? 0 : 1;
    return da - db || a.path.localeCompare(b.path);
  });
}

/** How many files each folder holds, those in its subfolders included. */
export function fileCounts(entries: TreeEntry[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    if (entry.type !== "file") continue;
    for (let dir = parentOf(entry.path); dir; dir = parentOf(dir)) counts.set(dir, (counts.get(dir) ?? 0) + 1);
  }
  return counts;
}

/** Files whose path contains every word of the filter, shortest first. */
export function findFiles(entries: TreeEntry[], filter: string, limit = 50): TreeEntry[] {
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return entries
    .filter((e) => e.type === "file" && words.every((w) => e.path.toLowerCase().includes(w)))
    .sort((a, b) => a.path.length - b.path.length || a.path.localeCompare(b.path))
    .slice(0, limit);
}

export function nameOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

export function parentOf(path: string): string {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
}

export function formatSize(bytes: number | null): string {
  if (bytes === null) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
