"use client";

import { useEffect, useRef } from "react";

import { Slab } from "@/components/ui/slab";
import type { Task } from "@/lib/api";
import { shortNumber } from "@/lib/analytics";
import { durationLabel, sumUp, targetLabel, TASK_LABEL, torn } from "@/lib/tasks";
import { cn } from "@/lib/utils";

const TORN = torn(3, 4);

function Figure({ name, value, unit, bad }: { name: string; value: string; unit?: string; bad?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{name}</dt>
      <dd className="figure mt-1 flex items-baseline gap-1.5">
        <span className={cn("text-3xl font-light leading-none", bad && "text-danger")}>{value}</span>
        {unit && <span className="text-xs text-muted-foreground">{unit}</span>}
      </dd>
    </div>
  );
}

/**
 * Every run as a slip of paper on a rail, the newest first. The longer it took, the longer the slip; red ones failed. Made for a mouse:
 * the list below has the same runs for the keyboard and for screen readers, so the rail is hidden from them.
 */
export function Slips({
  tasks,
  more,
  selected,
  near,
  onSelect,
  onNear,
}: {
  tasks: Task[];
  /** Older runs exist that aren't loaded. */
  more: boolean;
  selected: Task;
  near: Task | null;
  onSelect: (id: string) => void;
  onNear: (id: string | null) => void;
}) {
  const sum = sumUp(tasks);
  const longest = Math.max(1, ...tasks.map((t) => t.duration_ms));
  const shown = near ?? selected;

  // Chosen in the list, its slip may hang outside the window of a small screen.
  const rail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = rail.current;
    const slip = box?.querySelector<HTMLElement>(`[data-slip="${selected.id}"]`);
    if (!box || !slip) return;
    const [room, at] = [box.getBoundingClientRect(), slip.getBoundingClientRect()];
    if (at.left < room.left || at.right > room.right) box.scrollLeft += at.left - room.left - (room.width - at.width) / 2;
  }, [selected.id]);

  return (
    <Slab>
      <dl className="grid grid-cols-2 gap-x-8 gap-y-5 px-5 pb-6 pt-5 sm:flex sm:flex-wrap sm:gap-x-12">
        <Figure name={more ? "Latest runs" : "Runs"} value={tasks.length.toLocaleString()} />
        <Figure name="Failed" value={sum.failed.toLocaleString()} bad={sum.failed > 0} />
        <Figure name="Usually takes" value={sum.usually === null ? "–" : durationLabel(sum.usually)} />
        <Figure name="Tokens" value={shortNumber(sum.tokens)} />
      </dl>
      <div ref={rail} aria-hidden className="overflow-x-auto overflow-y-hidden px-5 pb-3 [scrollbar-width:none]" onPointerLeave={() => onNear(null)}>
        <div className="flex h-40 w-fit min-w-full items-start border-t-4 border-border-strong">
          {tasks.map((t, i) => {
            const here = t.id === selected.id;
            return (
              <span
                key={t.id}
                data-slip={t.id}
                onPointerEnter={() => onNear(t.id)}
                onClick={() => onSelect(t.id)}
                className="group/slip relative flex h-full w-4 max-w-9 shrink-0 grow cursor-pointer justify-center"
              >
                <span
                  className={cn("slip relative w-2.5 max-w-5 grow", here ? "slip-out mx-px" : "mx-[3px] group-hover/slip:translate-y-1")}
                  // By the square root: one run that timed out would leave nothing to see of the others.
                  style={{ height: `${10 + Math.sqrt(t.duration_ms / longest) * 78}%`, "--i": Math.min(i, 24), "--step": "22ms" } as React.CSSProperties}
                >
                  <span
                    className={cn("grow-up absolute inset-0", t.status === "failed" ? "bg-danger" : here || t.id === near?.id ? "bg-foreground" : "bg-foreground/55")}
                    style={{ clipPath: TORN, transformOrigin: "top" }}
                  />
                </span>
                <span className={cn("absolute -top-1.5 h-2 w-3 rounded-sm transition-colors", here ? "bg-primary" : "bg-border-strong")} />
              </span>
            );
          })}
        </div>
      </div>
      <p aria-hidden className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 border-t border-border px-5 py-3 text-xs text-muted-foreground">
        <span className="min-w-0 truncate">
          <span className="text-foreground">{TASK_LABEL[shown.kind]}</span> on <span className={cn(shown.kind !== "issue_plan" && "font-mono")}>{targetLabel(shown)}</span>,{" "}
          <span className="figure">{durationLabel(shown.duration_ms)}</span>
        </span>
        <span>Newest first. The longer the slip, the longer it took.</span>
      </p>
    </Slab>
  );
}
