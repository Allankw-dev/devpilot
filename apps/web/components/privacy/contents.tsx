"use client";

import { useSectionInView } from "@/lib/use-section-in-view";
import { cn } from "@/lib/utils";

/** The way around the page. It follows along on a wide window; on a small one it stands once, before the text. */
export function Contents({ parts }: { parts: { id: string; title: string }[] }) {
  const current = useSectionInView(parts.map((p) => p.id));
  return (
    <nav aria-label="On this page" className="lg:sticky lg:top-8">
      <ul className="flex flex-wrap gap-x-1 gap-y-1 lg:block lg:space-y-0.5">
        {parts.map(({ id, title }) => (
          <li key={id}>
            <a
              href={`#${id}`}
              aria-current={current === id ? "location" : undefined}
              className={cn(
                "block rounded-md px-3 py-1.5 text-sm transition-colors hover:bg-foreground/5",
                current === id ? "bg-foreground/6 font-medium text-foreground" : "text-muted-foreground",
              )}
            >
              {title}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
