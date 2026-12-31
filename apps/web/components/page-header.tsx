import { ArrowLeft } from "lucide-react";
import Link from "next/link";

/** The way back to the list a page belongs to. */
export function BackLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="group -ml-1 mb-4 inline-flex items-center gap-1.5 rounded-sm px-1 py-0.5 text-sm text-muted-foreground hover:text-foreground">
      <ArrowLeft className="h-4 w-4 transition-transform duration-(--time-quick) group-hover:-translate-x-0.5" aria-hidden /> {children}
    </Link>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-7 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <h1 className="font-display text-[2.25rem] font-normal leading-[1.05] tracking-[-0.012em] wrap-anywhere sm:text-[2.625rem]">{title}</h1>
        {description && <div className="mt-2 max-w-[68ch] text-[0.9375rem] leading-6 text-muted-foreground">{description}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 pb-1">{actions}</div>}
    </div>
  );
}
