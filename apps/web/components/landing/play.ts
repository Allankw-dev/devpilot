import type { CSSProperties } from "react";

/** When a part of a demo plays, in milliseconds after it is seen, and where it comes from. For .play, .play-wipe and .key. */
export function at(delay: number, from?: string): CSSProperties {
  return { "--at": `${delay}ms`, ...(from && { "--from": from }) } as CSSProperties;
}
