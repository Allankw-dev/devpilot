"use client";

import { Check, ChevronRight, X } from "lucide-react";
import { useState } from "react";

import { FilePath } from "@/components/file-path";
import { Card } from "@/components/ui/card";
import type { DiffLine, Finding } from "@/lib/api";
import { config } from "@/lib/config";
import { EXAMPLE, WRONG_FILE } from "@/lib/example-review";
import { findingPlace } from "@/lib/findings";
import { reviewScore } from "@/lib/site";
import { cn } from "@/lib/utils";

const REAL: Record<string, string> = {
  "src/auth/session.ts": "That one is a real bug. A session that ends tomorrow is greater than now, so this line sends away everyone who is signed in.",
  "src/auth/cookies.ts": "That one is a real bug. The old line divided by 1000 and the new one doesn’t, so the number of seconds is a thousand times too high.",
};

const [ABOVE, BELOW] = [4, 2];

/** The changed lines around a finding, as in the diff further down. */
function linesAround(finding: Finding): DiffLine[] {
  const lines = EXAMPLE.files.files.find((f) => f.path === finding.file)?.hunks.flatMap((h) => h.lines) ?? [];
  const at = lines.findIndex((l) => l.new_no === finding.start_line);
  return lines.slice(Math.max(0, at - ABOVE), at + BELOW);
}

const LOOK = { add: "bg-success/10", del: "bg-danger/10", ctx: "" } as const;
const SIGN = { add: "+", del: "−", ctx: " " } as const;
const SAID = { add: "added", del: "removed", ctx: undefined } as const;

function Code({ finding }: { finding: Finding }) {
  return (
    <div tabIndex={0} role="group" aria-label="Code" className="arrive mt-1 overflow-x-auto rounded-md border border-border bg-background py-1.5">
      <table aria-label={`The code of “${finding.title}”`} className="w-full border-collapse font-mono text-xs leading-5">
        <tbody>
          {linesAround(finding).map((l, i) => (
            <tr key={i} className={cn(LOOK[l.kind], l.new_no === finding.start_line && "shadow-[inset_3px_0_0_hsl(var(--warning))]")}>
              <td className="w-10 select-none pl-3 text-right text-muted-foreground">{l.new_no ?? l.old_no}</td>
              <td className="w-6 select-none px-2 text-muted-foreground" aria-label={SAID[l.kind]}>
                {SIGN[l.kind]}
              </td>
              <td className="whitespace-pre pr-4">{l.text}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One of the example's findings is wrong on purpose: an AI review is sometimes, and reading it is a skill. */
export function WrongOne({ findings }: { findings: Finding[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const [picked, setPicked] = useState<Finding | null>(null);
  const solved = picked?.file === WRONG_FILE;
  return (
    <Card role="region" aria-labelledby="wrong-one" className="p-5 sm:p-6">
      <h3 id="wrong-one" className="font-display text-3xl leading-tight">
        One of these findings is wrong. Which one?
      </h3>
      <p className="mt-2 max-w-[62ch] text-sm text-muted-foreground">
        AI reviews make mistakes, so you have to be able to check them quickly. Look at the code, then pick the one that isn’t a bug.
      </p>
      <ul className="mt-5 grid grid-cols-1 gap-2">
        {findings.map((f) => {
          const here = picked?.id === f.id;
          const wrong = f.file === WRONG_FILE;
          return (
            <li key={f.id}>
              <div className="flex gap-x-2 max-sm:flex-col sm:items-stretch">
                <button
                  type="button"
                  aria-pressed={here}
                  onClick={() => setPicked(f)}
                  className={cn(
                    "press flex min-w-0 flex-1 items-center gap-3 rounded-md border px-4 py-3 text-left text-sm",
                    here ? (wrong ? "border-success bg-success/8" : "border-danger/70 bg-danger/6") : "border-border-strong/60 hover:border-border-strong hover:bg-foreground/[0.035]",
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "grid h-6 w-6 shrink-0 place-items-center rounded-full border",
                      here ? (wrong ? "border-success bg-success text-background" : "border-danger bg-danger text-background") : "border-border-strong",
                    )}
                  >
                    {here && (wrong ? <Check className="arrive h-3.5 w-3.5" /> : <X className="arrive h-3.5 w-3.5" />)}
                  </span>
                  <span className="min-w-0">
                    <span className="block font-medium">{f.title}</span>
                    <FilePath path={findingPlace(f)} className="text-xs" />
                  </span>
                </button>
                <button
                  type="button"
                  aria-expanded={open === f.id}
                  aria-label={`The code of “${f.title}”`}
                  onClick={() => setOpen(open === f.id ? null : f.id)}
                  className="press inline-flex h-9 shrink-0 items-center gap-1.5 self-start rounded-md px-2.5 text-sm sm:h-auto sm:self-stretch text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground"
                >
                  <ChevronRight aria-hidden className={cn("turns h-4 w-4", open === f.id && "rotate-90")} />
                  Code
                </button>
              </div>
              {open === f.id && <Code finding={f} />}
            </li>
          );
        })}
      </ul>
      <div role="status" className="text-sm leading-6">
        {picked && (
          <div key={picked.id} className="arrive mt-5 max-w-[68ch] border-t border-border pt-4">
            {solved ? (
              <>
                <p>
                  <strong className="font-medium text-success">Right.</strong> Two lines higher, <code className="font-mono text-xs">if (!user) return failed(…)</code> already stops when the
                  password is wrong, so there is always a user here.
                </p>
                <p className="mt-2 text-muted-foreground">
                  We wrote this mistake into the example because real ones happen: in our own test, {reviewScore.falseAlarms} changes without a bug got a finding anyway. In the app you dismiss one with
                  a press.{" "}
                  <a href={`${config.repoUrl}/blob/main/docs/REVIEW_SCORE.md`} className="text-primary underline underline-offset-2">
                    See every result
                  </a>
                </p>
              </>
            ) : (
              <p>
                <strong className="font-medium text-danger">Not this one.</strong> {REAL[picked.file]}
              </p>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
