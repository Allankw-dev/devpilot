import type { GraphFile } from "@/lib/api";

export interface MapSide {
  shown: string[]; // paths, in the order the API gives them
  more: number; // how many don't fit in the picture
}

export interface FileMapData {
  uses: MapSide;
  packages: number; // imports of outside packages, counted once each
  usedBy: MapSide;
  further: number; // files a change could reach through the ones that import it
}

/** Each path once: a file can import another on several lines. */
function side(paths: string[], most: number): MapSide {
  const all = [...new Set(paths)];
  // One place goes to "and 3 more", so nothing is ever left out silently.
  const shown = all.length > most ? all.slice(0, most - 1) : all;
  return { shown, more: all.length - shown.length };
}

/** What the picture of one file shows: the files right beside it, and only a number for those further away. */
export function fileMap(file: GraphFile, most = 7): FileMapData {
  const uses = file.imports.flatMap((i) => (i.path && i.path !== file.path ? [i.path] : []));
  const usedBy = file.imported_by.flatMap((i) => (i.path !== file.path ? [i.path] : []));
  return {
    uses: side(uses, most),
    packages: new Set(file.imports.filter((i) => i.kind === "external").map((i) => packageOf(i.spec))).size,
    usedBy: side(usedBy, most),
    further: Math.max(0, file.impact.total - file.impact.direct),
  };
}

/** The package an import belongs to: "os.path" is os, "@scope/kit/button" is @scope/kit. */
function packageOf(spec: string): string {
  const parts = spec.split("/");
  if (spec.startsWith("@")) return parts.slice(0, 2).join("/");
  return parts.length > 1 ? parts[0] : spec.split(".")[0];
}

/** The middle of row `i` of `n`, when the rows are centred in `height`. */
export function rowMiddle(i: number, n: number, rowHeight: number, height: number): number {
  return (height - n * rowHeight) / 2 + (i + 0.5) * rowHeight;
}

/** A thread from the file in the middle (x 0) to a neighbour (x `width`), level at both ends. */
export function thread(fromY: number, toY: number, width: number): string {
  const bend = width / 2;
  return `M0 ${fromY}C${bend} ${fromY} ${bend} ${toY} ${width} ${toY}`;
}
