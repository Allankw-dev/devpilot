"use client";

import { Badge } from "@/components/ui/badge";
import type { Repo } from "@/lib/api";
import { ago } from "@/lib/format";
import { useNow } from "@/lib/use-now";
import { cn } from "@/lib/utils";

const WAITING_FOR_WORKER_MS = 90_000;
const cellButton = "rounded-md border border-border px-2 py-0.5 text-xs hover:bg-muted disabled:opacity-50";

export function IndexCell({
  repo,
  canIndex,
  busy,
  onStart,
  onCancel,
  cancelling,
  cancelError,
}: {
  repo: Repo;
  canIndex: boolean;
  busy: boolean;
  onStart: () => void;
  onCancel: () => void;
  cancelling: boolean;
  cancelError?: string | null;
}) {
  const { index } = repo;
  const now = useNow();
  const active = index.status === "queued" || index.status === "running";
  const waitingTooLong =
    index.status === "queued" &&
    index.queued_at !== null &&
    now - new Date(index.queued_at).getTime() > WAITING_FOR_WORKER_MS;

  const status = {
    none: { tone: "neutral", text: "Not indexed", detail: "" },
    queued: { tone: "neutral", text: "Queued…", detail: "" },
    running: { tone: "neutral", text: "Indexing…", detail: `${index.files} files` },
    ready: { tone: "success", text: "Indexed", detail: `${index.chunks.toLocaleString()} chunks · ${ago(index.indexed_at)}` },
    failed: { tone: "danger", text: "Failed", detail: "" },
    cancelled: { tone: "neutral", text: "Cancelled", detail: "" },
  } as const;
  // A status this version does not know yet (a newer server) shows as its own name, never a crash.
  const shown = status[index.status] ?? { tone: "neutral", text: index.status, detail: "" };

  const action = index.status === "none" ? "Index" : index.status === "failed" ? "Retry" : "Re-index";

  return (
    <div className="space-y-0.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Badge tone={shown.tone}>{shown.text}</Badge>
        {shown.detail && <span className="text-xs text-muted-foreground">{shown.detail}</span>}
        {canIndex && !active && (
          <button type="button" onClick={onStart} disabled={busy || repo.default_branch === null} className={cellButton}>
            {action}
          </button>
        )}
        {canIndex && active && (
          <button type="button" onClick={onCancel} disabled={cancelling} className={cellButton}>
            Cancel
          </button>
        )}
      </div>
      {index.error && (
        <p
          className={cn("text-xs", index.status === "failed" ? "text-danger" : "text-muted-foreground")}
          title={index.error}
        >
          {index.error}
        </p>
      )}
      {cancelError && (
        <p role="alert" className="text-xs text-danger">
          {cancelError}
        </p>
      )}
      {waitingTooLong && (
        <p className="text-xs text-muted-foreground">
          Still waiting to start. Is the worker running? See docs/INDEXING.md.
        </p>
      )}
      {index.status === "ready" && index.skipped_chunks > 0 && (
        <p
          className="text-xs text-muted-foreground"
          title="Pieces of code that looked like passwords or keys are never stored or sent to the AI."
        >
          {index.skipped_chunks} skipped (looked like secrets)
        </p>
      )}
    </div>
  );
}
