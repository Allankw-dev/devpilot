"use client";

import { Check, CircleDashed, LoaderCircle, X } from "lucide-react";

import { Card } from "@/components/ui/card";
import { Facts } from "@/components/ui/facts";
import { IconTile } from "@/components/ui/row";
import type { CiRunRow } from "@/lib/api";
import { CATEGORY_LABEL } from "@/lib/ci-markdown";
import { ago } from "@/lib/format";
import type { Tone } from "@/lib/labels";
import { cn } from "@/lib/utils";

const OUTCOME: Record<string, { word: string; tone: Tone }> = {
  success: { word: "Passed", tone: "success" },
  failure: { word: "Failed", tone: "danger" },
  timed_out: { word: "Timed out", tone: "danger" },
  startup_failure: { word: "Couldn’t start", tone: "neutral" },
  action_required: { word: "Needs approval", tone: "neutral" },
  cancelled: { word: "Cancelled", tone: "neutral" },
  skipped: { word: "Skipped", tone: "neutral" },
};

/** GitHub's word for how a run ended, or what it is doing now, as people would say it. */
function outcomeOf(run: CiRunRow): { word: string; tone: Tone; active: boolean } {
  if (run.conclusion) {
    const known = OUTCOME[run.conclusion];
    return { word: known?.word ?? sentence(run.conclusion), tone: known?.tone ?? "neutral", active: false };
  }
  return { word: run.status ? sentence(run.status) : "Unknown", tone: "neutral", active: run.status === "in_progress" };
}

const sentence = (code: string) => (code.charAt(0).toUpperCase() + code.slice(1)).replaceAll("_", " ");

/** How the run ended, and what the analysis says about it in a few words. */
export function RunStanding({ run }: { run: CiRunRow }) {
  const { word, tone, active } = outcomeOf(run);
  const Icon = active ? LoaderCircle : tone === "danger" ? X : tone === "success" ? Check : CircleDashed;
  const { analysis } = run;
  const done = analysis?.status === "ready" ? analysis : null;
  return (
    <Card>
      <div className="flex items-center gap-4 px-5 py-5">
        <IconTile tone={tone} className="h-11 w-11">
          <Icon className={cn("h-5.5 w-5.5", active && "motion-safe:animate-spin")} />
        </IconTile>
        <div className="min-w-0">
          <p className={cn("text-xl font-medium leading-6 tracking-[-0.01em]", tone === "danger" && "text-danger", tone === "success" && "text-success")}>{word}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">{run.updated_at ? ago(run.updated_at) : "Time unknown"}</p>
        </div>
      </div>
      <Facts
        facts={[
          ["Branch", run.branch && <span className="font-mono text-xs">{run.branch}</span>],
          ["Started by", run.event?.replaceAll("_", " ")],
          ["Kind of failure", done && (done.category ? CATEGORY_LABEL[done.category] : "Unclear")],
          ["Confidence", done && sentence(done.confidence ?? "unknown")],
        ]}
      />
    </Card>
  );
}
