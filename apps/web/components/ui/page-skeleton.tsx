import { Skeleton } from "@/components/ui/skeleton";

/** A page of one thing with a column beside it, on its way. `label` is read out. */
export function PageSkeleton({ label }: { label: string }) {
  return (
    <div role="status">
      <span className="sr-only">{label}</span>
      <Skeleton className="h-10 w-3/5" />
      <Skeleton className="mt-4 h-4 w-72 max-w-full" />
      <div className="mt-8 grid gap-6 xl:grid-cols-[minmax(0,1fr)_18rem] xl:gap-7">
        <Skeleton className="h-72 rounded-lg" />
        <Skeleton className="h-72 rounded-lg max-xl:-order-1 max-xl:h-28" />
      </div>
    </div>
  );
}
