import { cn } from "@/lib/utils";

/** What travels: towards the plug for as long as it lasts, one pulse back after an answer, or nothing. */
export type Flow = "out" | "back" | null;

/**
 * A cable with its plug, lying across on a wide block and hanging down on a narrow one. `plugged` pushes the plug into what stands after
 * it; `spare` is a cable that only carries something when the first one can't. Decorative: the blocks say how things stand in words.
 */
export function Cable({ plugged, spare = false, flow = null, className }: { plugged: boolean; spare?: boolean; flow?: Flow; className?: string }) {
  const color = plugged ? (spare ? "text-border-strong" : "text-primary") : "text-border-strong";
  return (
    <span aria-hidden data-plugged={plugged} data-flow={flow ?? undefined} className={cn("cable relative block", color, className)}>
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="cable-cord absolute inset-0 h-full w-full overflow-visible max-wire:hidden">
        <path
          d="M0 20 C 30 32, 70 32, 100 20"
          fill="none"
          stroke="currentColor"
          strokeWidth={spare ? 2 : 3}
          strokeDasharray={spare ? "5 5" : undefined}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <span className={cn("cable-cord absolute inset-y-0 left-1/2 w-0 -translate-x-1/2 border-l-3 border-current wire:hidden", spare && "border-l-2 border-dashed")} />
      {flow && plugged && (
        <span key={flow} className={cn("cable-flow absolute inset-0", `cable-flow-${flow}`)}>
          <span className="absolute -left-1.5 top-1/2 h-3 w-3 -translate-y-1/2 rounded-full bg-foreground max-wire:-top-1.5 max-wire:left-1/2 max-wire:-translate-x-1/2 max-wire:translate-y-0" />
        </span>
      )}
      <span className="cable-plug absolute inset-0">
        <span className="absolute right-0 top-1/2 flex -translate-y-1/2 items-center max-wire:-bottom-2 max-wire:left-1/2 max-wire:right-auto max-wire:top-auto max-wire:-translate-x-1/2 max-wire:translate-y-0 max-wire:rotate-90">
          <span className="h-4 w-4 rounded-l-md rounded-r-[2px] bg-current" />
          <span className="grid gap-1">
            <span className="block h-[3px] w-2 rounded-r-sm bg-foreground/70" />
            <span className="block h-[3px] w-2 rounded-r-sm bg-foreground/70" />
          </span>
        </span>
      </span>
    </span>
  );
}
