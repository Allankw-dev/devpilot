import { cn } from "@/lib/utils";

/** A block of ink with a thick lower edge, for the one thing a screen puts first. Its colors re-theme everything inside. */
export function Slab({ className, ...props }: React.HTMLAttributes<HTMLElement>) {
  return <article className={cn("sidebar-ink slab mb-[7px] min-w-0 rounded-lg bg-sidebar dark:ring-1 dark:ring-border", className)} {...props} />;
}
