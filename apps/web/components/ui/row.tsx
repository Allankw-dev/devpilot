import Link from "next/link";

import type { Tone } from "@/lib/labels";
import { cn } from "@/lib/utils";

const TILE: Record<Tone, string> = {
  neutral: "bg-foreground/6 text-muted-foreground",
  success: "bg-success/12 text-success",
  danger: "bg-danger/12 text-danger",
  warning: "bg-warning/12 text-warning",
  primary: "bg-primary/12 text-primary",
};

/** The square at the start of a row that says at a glance how it stands. Decorative: the row says it in words too. */
export function IconTile({ tone = "neutral", className, children }: { tone?: Tone; className?: string; children: React.ReactNode }) {
  return (
    <span aria-hidden className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-md", TILE[tone], className)}>
      {children}
    </span>
  );
}

/**
 * One row of a list. The whole row leads where its `RowLink` does; put anything else that can be pressed in a `RowAction`, which lies
 * above that link. `walker` names it for `useWalk`, in a list whose order can change.
 */
export function Row({ children, id, walker, className }: { children: React.ReactNode; id?: string; walker?: string; className?: string }) {
  return (
    <li id={id} data-walker={walker} className={cn("group relative flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 transition-colors hover:bg-foreground/[0.035]", className)}>
      {children}
    </li>
  );
}

/** A link that covers its whole row. Use `RowLink` for our own pages; this is for a plain link to another site. */
export const ROW_LINK =
  "font-medium after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-primary";

export function RowLink({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) {
  return (
    <Link href={href} className={cn(ROW_LINK, className)}>
      {children}
    </Link>
  );
}

/** How the row stands, in words. A column of its own on a wide window; below the title, in line with it, on a phone. */
export function RowStatus({ children }: { children: React.ReactNode }) {
  return <div className="min-w-0 flex-1 basis-24 pl-13 leading-4 sm:w-52 sm:flex-none sm:basis-auto sm:pl-0">{children}</div>;
}

/**
 * `quiet`: with a mouse it shows only on the row someone points at or tabs into; a tablet always shows it. A phone has no room for it, so
 * the page the row leads to must offer the same.
 */
export function RowAction({ children, quiet = false }: { children: React.ReactNode; quiet?: boolean }) {
  return (
    <span
      className={cn(
        "relative z-10 flex items-center justify-end gap-1.5 transition-opacity sm:min-w-29",
        quiet && "max-sm:hidden [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-focus-within:opacity-100 [@media(hover:hover)]:group-hover:opacity-100",
      )}
    >
      {children}
    </span>
  );
}
