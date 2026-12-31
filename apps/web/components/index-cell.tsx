"use client";

import { Check, CircleDashed, LoaderCircle, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { IconTile } from "@/components/ui/row";
import type { Repo, RepoIndex } from "@/lib/api";
import { ago } from "@/lib/format";
import type { Tone } from "@/lib/labels";
import { useNow } from "@/lib/use-now";
import { cn } from "@/lib/utils";

const WAITING_FOR_WORKER_MS = 90_000;

type StepState = "done" | "running" | "failed" | "todo";
interface Step {
  state: StepState;
  text: string;
}

/** An index is made in two steps, the map first. It is this run's map when it was drawn after the run was asked for. */
function stepsOf(index: RepoIndex): { map: Step; search: Step; onlySearchFailed: boolean } {
  const active = index.status === "queued" || index.status === "running";
  const freshMap = index.mapped_at !== null && index.queued_at !== null && new Date(index.mapped_at) >= new Date(index.queued_at);
  const mapped = `Dependency map: ${index.mapped_files.toLocaleString()} ${index.mapped_files === 1 ? "file" : "files"} · ${ago(index.mapped_at)}`;
  const failed = index.status === "failed";

  let map: Step = { state: "todo", text: "Dependency map: not drawn yet" };
  if (index.mapped_at) map = { state: "done", text: mapped };
  if (active && !freshMap) map = { state: index.status === "running" ? "running" : "todo", text: index.mapped_at ? mapped : "Dependency map: comes first" };
  if (failed && !freshMap)
    map = { state: "failed", text: index.mapped_at ? `Still the earlier map: ${mapped.replace("Dependency map: ", "")}` : "Dependency map: not finished" };

  let search: Step = { state: "todo", text: "AI search: not ready yet" };
  if (index.status === "ready") search = { state: "done", text: `AI search: ${index.chunks.toLocaleString()} pieces of code · ${ago(index.indexed_at)}` };
  else if (index.status === "running" && freshMap) search = { state: "running", text: `AI search: ${index.files.toLocaleString()} files read so far` };
  else if (failed && freshMap) search = { state: "failed", text: "AI search: not finished" };
  if (index.searchable && index.status !== "ready") search = { ...search, text: "AI search still uses the last finished index." };

  return { map, search, onlySearchFailed: failed && freshMap };
}

/** How far the code index is, and the button to start or stop it. */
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
    !index.error && // with a reason, it is waiting for its next automatic try
    index.queued_at !== null &&
    now - new Date(index.queued_at).getTime() > WAITING_FOR_WORKER_MS;
  const { map, search, onlySearchFailed } = stepsOf(index);

  const status: Record<string, { tone: Tone; text: string }> = {
    none: { tone: "neutral", text: "Not indexed" },
    queued: { tone: "primary", text: "Queued…" },
    running: { tone: "primary", text: "Indexing…" },
    ready: { tone: "success", text: "Indexed" },
    mapped: { tone: "success", text: "Map ready" },
    failed: { tone: "danger", text: onlySearchFailed ? "AI search failed" : "Failed" },
    cancelled: { tone: "neutral", text: "Cancelled" },
  };
  // A status this version does not know yet (a newer server) shows as its own name, never a crash.
  const shown = status[index.status] ?? { tone: "neutral", text: index.status };
  const Icon = active ? LoaderCircle : shown.tone === "success" ? Check : shown.tone === "danger" ? X : CircleDashed;
  const first = index.status === "none";
  const action = first ? "Index" : index.status === "failed" ? "Retry" : "Re-index";
  const note = "text-xs leading-relaxed text-muted-foreground";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
        <IconTile tone={shown.tone}>
          <Icon className={cn("h-4.5 w-4.5", active && "motion-safe:animate-spin")} />
        </IconTile>
        <div className="min-w-0 flex-1 basis-40">
          <p className={cn("font-medium", shown.tone === "danger" && "text-danger")}>{shown.text}</p>
          {index.error && <p className={cn("mt-0.5 text-xs leading-relaxed", index.status === "failed" ? "text-danger" : "text-muted-foreground")}>{index.error}</p>}
        </div>
        {canIndex && !active && (
          <Button size={first ? "md" : "sm"} variant={first ? "primary" : "outline"} onClick={onStart} disabled={busy || repo.default_branch === null}>
            {action}
          </Button>
        )}
        {canIndex && active && (
          <Button size="sm" onClick={onCancel} disabled={cancelling}>
            Cancel
          </Button>
        )}
      </div>

      <ol className="grid gap-x-3 gap-y-4 sm:grid-cols-2">
        <StepLine step={map} hint="Read from import statements, without AI. The merge brief and Impact use it." />
        <StepLine step={search} hint="Lets the assistant and code search answer questions about this repository." />
      </ol>

      {cancelError && (
        <p role="alert" className="text-xs text-danger">
          {cancelError}
        </p>
      )}
      {waitingTooLong && (
        <p className={note}>
          Still waiting to start. If it stays like this, cancel it and start it again. On your own server, check that the
          worker is running.
        </p>
      )}
      {index.status === "ready" && index.skipped_chunks > 0 && (
        <p className={note}>
          {index.skipped_chunks} {index.skipped_chunks === 1 ? "piece" : "pieces"} skipped (looked like secrets). Those are never stored or sent to the AI.
        </p>
      )}
    </div>
  );
}

const BAR: Record<StepState, string> = { done: "bg-success", running: "bg-primary skeleton", failed: "bg-danger", todo: "bg-foreground/12" };

function StepLine({ step, hint }: { step: Step; hint: string }) {
  return (
    <li>
      <span aria-hidden className={cn("block h-1 rounded-full transition-colors duration-(--time-settle)", BAR[step.state])} />
      <p className="figure mt-2.5 text-sm">{step.text}</p>
      <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{hint}</p>
    </li>
  );
}
