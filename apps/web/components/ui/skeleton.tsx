import { cn } from "@/lib/utils";

/** A grey block in the place of something still loading. */
export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden data-skeleton className={cn("skeleton block rounded-md bg-foreground/8", className)} />;
}

const WIDTHS = ["w-3/5", "w-2/5", "w-1/2", "w-2/3", "w-1/3"];

/** Rows of a list that is loading, in the shape it will have, so the page doesn't jump. `label` is read out. */
export function SkeletonRows({ label, rows = 6, className }: { label: string; rows?: number; className?: string }) {
  return (
    <div role="status" className={cn("divide-y divide-border", className)}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-4 py-3.5">
          <Skeleton className="h-9 w-9 shrink-0" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className={cn("h-3.5", WIDTHS[i % WIDTHS.length])} />
            <Skeleton className="h-3 w-1/4" />
          </div>
          <Skeleton className="hidden h-3 w-24 sm:block" />
        </div>
      ))}
    </div>
  );
}
