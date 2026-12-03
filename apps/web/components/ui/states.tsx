import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

/** Shown while a request is running. Plain words, announced to screen readers. */
export function LoadingState({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <p role="status" className={cn("flex items-center gap-2 text-sm text-muted-foreground", className)}>
      <span
        aria-hidden="true"
        className="h-3.5 w-3.5 shrink-0 rounded-full border-2 border-border-strong border-t-transparent motion-safe:animate-spin"
      />
      {children}
    </p>
  );
}

/** Shown when a request failed. Says what failed and, when it can be retried, offers the retry. */
export function ErrorState({
  children,
  onRetry,
  className,
}: {
  children: React.ReactNode;
  onRetry?: () => void;
  className?: string;
}) {
  return (
    <div role="alert" className={cn("flex flex-wrap items-center gap-3 text-sm text-danger", className)}>
      <span>{children}</span>
      {onRetry && (
        <Button size="sm" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

/** A screen or list with nothing in it yet: says why, and offers the next step. */
export function EmptyState({
  title,
  children,
  action,
  className,
}: {
  title: string;
  children?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <Card className={cn("mx-auto max-w-xl p-8 text-center", className)}>
      <h2 className="text-lg font-semibold">{title}</h2>
      {children && <p className="mt-2 text-sm text-muted-foreground">{children}</p>}
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </Card>
  );
}
