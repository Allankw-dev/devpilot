import type { CiState } from "@/lib/api";

export type Tone = "neutral" | "success" | "danger" | "warning" | "primary";

export const CI_LABEL: Record<CiState, { text: string; tone: Tone }> = {
  passing: { text: "Passing", tone: "success" },
  failing: { text: "Failing", tone: "danger" },
  running: { text: "Running", tone: "primary" },
  other: { text: "Other", tone: "neutral" },
  none: { text: "No runs", tone: "neutral" },
};

export const INDEX_LABEL: Record<string, string> = {
  none: "Not indexed",
  queued: "Queued",
  running: "Indexing",
  ready: "Indexed",
  mapped: "Map ready",
  failed: "Failed",
  cancelled: "Cancelled",
};

/** People other than viewers can start reviews, analyses and indexing. */
export function canWrite(role: string | undefined): boolean {
  return role === "owner" || role === "admin" || role === "member";
}
